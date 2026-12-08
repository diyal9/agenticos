"""Focused refusal and dependency checks for the project business flow."""

import json
import unittest
from hashlib import sha256
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from app.core.exceptions import (
    AuthorizationError,
    BadRequestError,
    ConcurrentChangeError,
    NotFoundError,
)
from app.core.permissions import AuthContext
from app.schemas.project_flow import (
    BuildSignoffCreate,
    DeliverableVersionCreate,
    MilestoneWorkflowStart,
    ProjectFlowRead,
    ReviewDecisionCreate,
    WebBuildReceipt,
)
from app.services.app_task import AppTaskService
from app.services.project_flow import ProjectFlowService


class ProjectFlowRulesTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.org_id = uuid4()
        self.ctx = AuthContext(user_id=uuid4(), organization_id=self.org_id, role="owner")
        self.service = ProjectFlowService(AsyncMock())

    async def test_milestone_rejects_personal_or_other_project_task(self):
        service = AppTaskService(self.service.db)
        project_id = uuid4()
        for project in [None, SimpleNamespace(id=uuid4())]:
            with (
                patch.object(
                    service, "_task", AsyncMock(return_value=(SimpleNamespace(), project))
                ),
                self.assertRaises(NotFoundError),
            ):
                await service.require_project_task(self.ctx, uuid4(), project_id)

    async def test_signoff_replay_does_not_duplicate_a_task_file(self):
        service = AppTaskService(self.service.db)
        path = "workbench-builds/test/archive.zip"
        with (
            patch.object(
                service, "require_project_task", AsyncMock(return_value=SimpleNamespace(id=uuid4()))
            ),
            patch(
                "app.services.app_task.task_repo.files",
                AsyncMock(return_value=[SimpleNamespace(project_path=path)]),
            ),
            patch("app.services.app_task.task_repo.add_file", new_callable=AsyncMock) as add,
        ):
            await service.link_signed_build(self.ctx, uuid4(), uuid4(), path, "test", "0" * 64)
        add.assert_not_awaited()

    async def test_discussion_cannot_run_a_different_workflow_as_the_project_binding(self):
        project = SimpleNamespace(id=uuid4())
        self.service.projects.get = AsyncMock(return_value=project)
        self.service.milestone_workflow = AsyncMock(return_value=SimpleNamespace(id=uuid4()))
        with (
            self.assertRaises(NotFoundError),
            patch(
                "app.services.project_flow.WorkflowExecutionService.start", new_callable=AsyncMock
            ) as start,
        ):
            await self.service.start_milestone_workflow(
                self.ctx,
                project.id,
                "production",
                MilestoneWorkflowStart(brief="Review build"),
                expected_workflow_id=uuid4(),
                conversation_id=uuid4(),
                message_id=uuid4(),
            )
        start.assert_not_awaited()

    async def test_unbound_chat_cannot_launch_a_project_workflow(self):
        with (
            patch(
                "app.services.project_flow.ConversationService.get_conversation",
                new=AsyncMock(return_value=SimpleNamespace(project_id=None)),
            ),
            self.assertRaises(NotFoundError),
        ):
            await self.service.start_discussion_workflow(self.ctx, uuid4(), uuid4(), "Review")

    async def test_workflow_links_require_both_resources_in_this_organization(self) -> None:
        project = SimpleNamespace(id=uuid4(), name="Project")
        workflow = SimpleNamespace(id=uuid4(), name="Workflow")
        hidden, unrelated = uuid4(), uuid4()
        bindings = {
            f"{self.org_id}/{project.id}/production": str(workflow.id),
            f"{self.org_id}/{hidden}/production": str(uuid4()),
            f"{uuid4()}/{unrelated}/production": str(uuid4()),
        }
        self.service.projects.get = AsyncMock(
            side_effect=[project, NotFoundError(message="Hidden", details={})]
        )
        with (
            patch.dict("os.environ", {"AGENTICOS_MILESTONE_WORKFLOWS": json.dumps(bindings)}),
            patch(
                "app.services.project_flow.WorkflowRegistryService.get",
                new=AsyncMock(return_value=workflow),
            ) as get,
        ):
            rows = await self.service.workflow_project_bindings(self.ctx)
            self.assertEqual(
                [(row.project_id, row.workflow_id) for row in rows], [(project.id, workflow.id)]
            )
            self.assertEqual(self.service.projects.get.await_count, 2)
            get.assert_awaited_once_with(self.ctx, workflow.id)
            self.service.projects.get = AsyncMock(return_value=project)
            get.side_effect = NotFoundError(message="Private workflow", details={})
            self.assertEqual(await self.service.workflow_project_bindings(self.ctx), [])

    async def test_signed_package_uses_project_bytes_and_rejects_replacement(self) -> None:
        project_id = uuid4()
        data = b"signed archive"
        digest = sha256(data).hexdigest()
        path = f"prototype-{digest}.zip"
        item = SimpleNamespace(
            kind="playable",
            reference_url=f"https://console.example/api/v1/projects/{project_id}/files/raw?path={path}",
        )
        with patch.object(self.service.projects, "file_bytes", new_callable=AsyncMock) as read:
            read.return_value = data
            matched = await self.service._signed_package(self.ctx, project_id, {"version": item})
            self.assertEqual((matched.sha256, matched.data), (digest, data))
            read.assert_awaited_once_with(self.ctx, project_id, path=path)
            read.return_value = b"replacement"
            with self.assertRaises(BadRequestError):
                await self.service._signed_package(self.ctx, project_id, {"version": item})
            with self.assertRaises(BadRequestError):
                await self.service._signed_package(self.ctx, uuid4(), {"version": item})

    def test_stale_node_revision_is_refused(self) -> None:
        node = SimpleNamespace(key="style", revision=3)
        with self.assertRaises(ConcurrentChangeError):
            self.service._revision(node, 2)
        self.service._revision(node, 3)

    async def test_h5_result_is_owned_and_pinned_to_the_preview_and_signed_inputs(self) -> None:
        project_id = uuid4()
        build = SimpleNamespace(
            id=uuid4(), kind="build", source="workbench", external_task_id="run"
        )
        inputs = {"production/build": str(build.id)}
        flow = SimpleNamespace(id=uuid4(), project_id=project_id)
        node = SimpleNamespace(
            id=uuid4(),
            key="device",
            owner_user_id=self.ctx.subject_id,
            revision=1,
            required_inputs=["production"],
        )
        preview = SimpleNamespace(
            id=uuid4(),
            kind="device_report",
            version="Cocos H5 试玩-deadbeef",
            reference_url="https://preview.example/game/",
            input_versions=inputs,
            external_task_id="run",
        )
        data = DeliverableVersionCreate(
            kind="h5_passed",
            version="result-1",
            summary="Three rounds",
            external_task_id=str(preview.id),
            input_versions=inputs,
            expected_node_revision=1,
        )
        self.service.projects.get = AsyncMock(return_value=SimpleNamespace(owner_user_id=uuid4()))
        with (
            patch.object(self.service, "_node", new=AsyncMock(return_value=(flow, node))),
            patch.object(self.service, "_validate_inputs", new=AsyncMock(return_value=[build])),
            patch.object(self.service, "read", new=AsyncMock()),
            patch(
                "app.services.project_flow.flow_repo.deliverables",
                new=AsyncMock(return_value=[preview]),
            ),
            patch(
                "app.services.project_flow.flow_repo.create_deliverable", new_callable=AsyncMock
            ) as save,
        ):
            await self.service.add_deliverable(self.ctx, project_id, "device", data)
            self.assertEqual(save.await_args.kwargs["kind"], "h5_passed")
            node.owner_user_id = uuid4()
            with self.assertRaises(AuthorizationError):
                await self.service.add_deliverable(self.ctx, project_id, "device", data)
            node.owner_user_id = self.ctx.subject_id
            preview.input_versions = {"production/build": str(uuid4())}
            with self.assertRaises(BadRequestError):
                await self.service.add_deliverable(self.ctx, project_id, "device", data)
            self.assertEqual(save.await_count, 1)

    async def test_only_owner_can_sign_the_exact_current_workbench_build_once(self) -> None:
        project_id = uuid4()
        owner = SimpleNamespace(owner_user_id=self.ctx.subject_id)
        other_user = uuid4()
        task = "agenticos-" + "a" * 32
        inputs = {"review/gameplay_review": uuid4()}
        archive = b"Workbench output"
        digest = sha256(archive).hexdigest()
        receipt = WebBuildReceipt(
            target="web",
            task=task,
            prototype_sha256="b" * 64,
            build_sha256=digest,
            signed_versions=inputs,
        )
        flow = SimpleNamespace(id=uuid4(), project_id=project_id)
        node = SimpleNamespace(
            id=uuid4(),
            key="production",
            owner_user_id=other_user,
            revision=3,
            executions=[
                {
                    "id": task,
                    "external_id": task,
                    "objective": "Build Web",
                    "input_versions": inputs,
                    "prototype_sha256": "b" * 64,
                }
            ],
        )
        provider = SimpleNamespace(
            read=AsyncMock(return_value=SimpleNamespace(build_receipt=receipt)),
            web_build_bytes=AsyncMock(return_value=archive),
        )
        signed_flow = ProjectFlowRead(
            id=flow.id,
            project_id=project_id,
            template_key="mobile-game",
            template_version=1,
            nodes=[],
        )
        self.service.projects.get = AsyncMock(return_value=owner)
        self.service.projects.add_file = AsyncMock()
        versions = []
        with (
            patch.object(self.service, "_node", new=AsyncMock(return_value=(flow, node))),
            patch.object(self.service, "_validate_inputs", new=AsyncMock()) as validate,
            patch.object(self.service, "_web_build_provider", new=AsyncMock(return_value=provider)),
            patch.object(self.service, "read", new=AsyncMock(return_value=signed_flow)),
            patch(
                "app.services.project_flow.flow_repo.deliverables",
                new=AsyncMock(return_value=versions),
            ),
            patch(
                "app.services.project_flow.flow_repo.create_deliverable",
                new=AsyncMock(return_value=SimpleNamespace(id=uuid4())),
            ) as save,
            patch("app.services.project_flow.flow_repo.create_decision", new=AsyncMock()) as decide,
        ):
            data = BuildSignoffCreate(build_sha256=digest, expected_node_revision=3)
            with self.assertRaises(AuthorizationError):
                await self.service.signoff_build(self.ctx, project_id, task, data)
            node.owner_user_id = None
            with self.assertRaises(ConcurrentChangeError):
                await self.service.signoff_build(
                    self.ctx, project_id, task, data.model_copy(update={"build_sha256": "c" * 64})
                )
            save.assert_not_awaited()
            result = await self.service.signoff_build(self.ctx, project_id, task, data)
            self.assertIs(result, signed_flow)
            self.assertEqual(
                [entry.kwargs["kind"] for entry in save.await_args_list],
                [
                    "handoff",
                    "work_order",
                    "build",
                ],
            )
            self.assertEqual(
                [entry.kwargs["verdict"] for entry in decide.await_args_list],
                [
                    "accepted",
                    "accepted",
                    "accepted",
                ],
            )
            validate.assert_awaited_once_with(
                self.ctx, flow.id, node, {key: str(value) for key, value in inputs.items()}
            )
            archive_path = f"workbench-builds/{task}/{digest}.zip"
            self.service.projects.add_file.assert_awaited_once_with(
                self.ctx, project_id, path=archive_path, data=archive
            )
            versions.append(
                SimpleNamespace(
                    source="workbench",
                    kind="build",
                    reference_url=f"/api/projects/{project_id}/files/raw?path={archive_path}",
                )
            )
            node.revision = 9
            await self.service.signoff_build(self.ctx, project_id, task, data)
            self.assertEqual(decide.await_count, 3)
            provider.web_build_bytes.assert_awaited_once()

    async def test_approval_requires_every_frozen_input(self) -> None:
        node = SimpleNamespace(key="review", required_inputs=["style", "prototype"])
        candidate = SimpleNamespace(input_versions={"style": str(uuid4())})
        with self.assertRaises(BadRequestError):
            await self.service._validate_inputs(self.ctx, uuid4(), node, candidate.input_versions)

    async def test_approval_rejects_wrong_node_and_unapproved_version(self) -> None:
        style = SimpleNamespace(id=uuid4(), key="style")
        prototype = SimpleNamespace(id=uuid4(), key="prototype")
        style_version = SimpleNamespace(
            id=uuid4(), node_id=style.id, kind="deliverable", legacy_whole_node=True
        )
        candidate = SimpleNamespace(input_versions={"style": str(style_version.id)})
        node = SimpleNamespace(key="review", required_inputs=["style"])
        with (
            patch("app.services.project_flow.flow_repo.nodes", new_callable=AsyncMock) as nodes,
            patch(
                "app.services.project_flow.flow_repo.deliverables", new_callable=AsyncMock
            ) as versions,
            patch(
                "app.services.project_flow.flow_repo.decisions", new_callable=AsyncMock
            ) as decisions,
        ):
            nodes.return_value = [style, prototype]
            versions.return_value = [style_version]
            decisions.return_value = []
            with self.assertRaises(BadRequestError):
                await self.service._validate_inputs(
                    self.ctx, uuid4(), node, candidate.input_versions
                )
            decisions.return_value = [
                SimpleNamespace(
                    deliverable_id=style_version.id, dimension="overall", verdict="accepted"
                )
            ]
            await self.service._validate_inputs(self.ctx, uuid4(), node, candidate.input_versions)
            style_version.node_id = prototype.id
            with self.assertRaises(BadRequestError):
                await self.service._validate_inputs(
                    self.ctx, uuid4(), node, candidate.input_versions
                )

    async def test_upstream_requires_all_items_and_their_signed_versions(self) -> None:
        source = SimpleNamespace(key="review", id=uuid4())
        node = SimpleNamespace(key="production", required_inputs=["review"])
        versions = [
            SimpleNamespace(id=uuid4(), kind=kind, node_id=source.id, legacy_whole_node=False)
            for kind in ("gameplay_review", "art_review", "limitations")
        ]
        candidate = SimpleNamespace(
            input_versions={f"review/{v.kind}": str(v.id) for v in versions}
        )
        accepted = [
            SimpleNamespace(deliverable_id=v.id, dimension=dimension, verdict="accepted")
            for v, dimension in zip(versions, ["gameplay", "art", "overall"], strict=True)
        ]
        with (
            patch(
                "app.services.project_flow.flow_repo.nodes", new=AsyncMock(return_value=[source])
            ),
            patch(
                "app.services.project_flow.flow_repo.deliverables",
                new=AsyncMock(return_value=versions),
            ),
            patch(
                "app.services.project_flow.flow_repo.decisions",
                new=AsyncMock(return_value=accepted),
            ),
        ):
            await self.service._validate_inputs(self.ctx, uuid4(), node, candidate.input_versions)
            accepted[1].verdict = "returned"
            with self.assertRaises(BadRequestError):
                await self.service._validate_inputs(
                    self.ctx, uuid4(), node, candidate.input_versions
                )
            candidate.input_versions = {"review": str(versions[0].id)}
            with self.assertRaises(BadRequestError):
                await self.service._validate_inputs(
                    self.ctx, uuid4(), node, candidate.input_versions
                )

    async def test_existing_discussion_is_reused_after_project_access_check(self) -> None:
        project_id = uuid4()
        self.service.projects.check_can_start = AsyncMock()
        node = SimpleNamespace(conversation_id=uuid4())
        with (
            patch.object(self.service, "_node", new=AsyncMock(return_value=(None, node))),
            patch.object(self.service, "read", new=AsyncMock(return_value=object())),
            patch("app.services.project_flow.ConversationService") as conversations,
        ):
            await self.service.open_discussion(self.ctx, project_id, "idea", "Idea")
            self.service.projects.check_can_start.assert_awaited_once_with(self.ctx, project_id)
            conversations.assert_not_called()

    async def test_first_discussion_creates_a_chat_owned_by_the_member_in_the_project(self) -> None:
        pid = uuid4()
        node = SimpleNamespace(conversation_id=None)
        cid = uuid4()
        self.service.projects.check_can_start = AsyncMock()
        with (
            patch.object(self.service, "_node", new=AsyncMock(return_value=(None, node))),
            patch.object(self.service, "read", new=AsyncMock(return_value=object())),
            patch(
                "app.services.project_flow.ConversationService.create_conversation",
                new=AsyncMock(return_value=SimpleNamespace(id=cid)),
            ) as create,
            patch("app.services.project_flow.flow_repo.bind_discussion", new=AsyncMock()) as bind,
        ):
            await self.service.open_discussion(self.ctx, pid, "review", "Discussion")
            data = create.await_args.args[0]
            self.assertEqual(
                (data.project_id, data.user_id, data.organization_id),
                (pid, self.ctx.subject_id, self.org_id),
            )
            bind.assert_awaited_once_with(self.service.db, node=node, conversation_id=cid)

    async def test_open_requires_use_access_before_creating_a_discussion(self) -> None:
        self.service.projects.check_can_start = AsyncMock(
            side_effect=AuthorizationError(message="View only", details={})
        )
        with patch.object(self.service, "_node", new=AsyncMock()) as lookup:
            with self.assertRaises(AuthorizationError):
                await self.service.open_discussion(self.ctx, uuid4(), "review", "Discussion")
            lookup.assert_not_awaited()

    async def test_output_can_only_cite_its_own_node_discussion(self) -> None:
        node = SimpleNamespace(id=uuid4(), key="review", revision=1, conversation_id=uuid4())
        self.service.projects.get = AsyncMock()
        data = DeliverableVersionCreate(
            kind="art_review", version="v2", source_message_id=uuid4(), expected_node_revision=1
        )
        with (
            patch.object(self.service, "_node", new=AsyncMock(return_value=(None, node))),
            patch(
                "app.services.project_flow.flow_repo.deliverables", new=AsyncMock(return_value=[])
            ),
            patch(
                "app.services.project_flow.conversation_repo.get_message_by_id",
                new=AsyncMock(return_value=SimpleNamespace(role="user", conversation_id=uuid4())),
            ),
            patch(
                "app.services.project_flow.flow_repo.create_deliverable", new=AsyncMock()
            ) as write,
        ):
            with self.assertRaises(BadRequestError):
                await self.service.add_deliverable(self.ctx, uuid4(), "review", data)
            write.assert_not_awaited()

    async def test_returned_candidate_cannot_be_accepted_overall(self) -> None:
        project_id = uuid4()
        deliverable_id = uuid4()
        flow = SimpleNamespace(id=uuid4(), project_id=project_id)
        node = SimpleNamespace(id=uuid4(), key="idea", revision=2)
        self.service.projects.get = AsyncMock()
        with (
            patch.object(self.service, "_node", new=AsyncMock(return_value=(flow, node))),
            patch("app.services.project_flow.flow_repo.deliverables", new=AsyncMock()) as versions,
            patch("app.services.project_flow.flow_repo.decisions", new=AsyncMock()) as decisions,
        ):
            versions.return_value = [
                SimpleNamespace(id=deliverable_id, kind="deliverable", legacy_whole_node=True)
            ]
            decisions.return_value = [SimpleNamespace(dimension="art", verdict="returned")]
            with self.assertRaises(BadRequestError):
                await self.service.decide(
                    self.ctx,
                    project_id,
                    "idea",
                    deliverable_id,
                    ReviewDecisionCreate(
                        dimension="overall", verdict="accepted", expected_node_revision=2
                    ),
                )


if __name__ == "__main__":
    unittest.main()
