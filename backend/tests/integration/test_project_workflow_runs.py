"""A project history shows only its entrypoint roots and same-project descendants."""

from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.permissions import AuthContext, OrgRoleName, Perm
from app.db.models.conversation import Conversation
from app.db.models.organization import OrganizationMember
from app.db.models.project_resource import ProjectResource
from app.db.models.user import User
from app.db.models.workflow import Workflow
from app.db.models.workflow_run import NodeRun
from app.repositories import project as project_repo
from app.repositories import workflow_approval as approval_repo
from app.repositories import workflow_run as run_repo
from app.services.project_resources import ProjectResourceService
from app.workflows.graph.model import NodeInstance, NodePosition, WorkflowGraph
from tests.integration.workflow_run_support import seed_run

pytestmark = [pytest.mark.anyio, pytest.mark.security]


async def test_project_entrypoint_history_keeps_waiting_children_and_tenant_boundary(
    engine: AsyncEngine,
) -> None:
    entry = NodeInstance(
        id=uuid4(),
        definition_id="core.input",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry,))
    parent = await seed_run(engine, graph)
    member = parent.principal, parent.org
    child = await seed_run(engine, graph, member=member)
    unrelated = await seed_run(engine, graph, member=member)
    async with parent.factory.begin() as db:
        for seeded in (parent, child, unrelated):
            await run_repo.update_run(db, run=seeded.run, update_data={"mode": "real"})
        project = await project_repo.create(
            db,
            organization_id=parent.org.id,
            owner_user_id=parent.principal.id,
            name="Ball duel",
            description="Trial",
            instructions="",
            default_agent_id=None,
            backend="state",
            visibility="private",
        )
        other_project = await project_repo.create(
            db,
            organization_id=parent.org.id,
            owner_user_id=parent.principal.id,
            name="Other game",
            description="Other",
            instructions="",
            default_agent_id=None,
            backend="state",
            visibility="private",
        )
        await run_repo.update_run(db, run=parent.run, update_data={"project_id": project.id})
        await run_repo.update_run(
            db,
            run=child.run,
            update_data={
                "project_id": project.id,
                "root_run_id": parent.run.id,
                "causation_run_id": parent.run.id,
                "status": "waiting_approval",
            },
        )
        await run_repo.update_run(
            db,
            run=unrelated.run,
            update_data={"project_id": other_project.id, "root_run_id": parent.run.id},
        )
    async with parent.factory.begin() as db:
        roots, runs, truncated = await run_repo.list_project_entrypoint_runs(
            db,
            organization_id=parent.org.id,
            project_id=project.id,
            workflow_id=parent.run.workflow_id,
        )
        assert [run.id for run in roots] == [parent.run.id]
        assert {run.id for run in runs} == {parent.run.id, child.run.id}
        assert any(run.status == "waiting_approval" for run in runs)
        assert truncated is False
        assert await run_repo.list_project_entrypoint_runs(
            db,
            organization_id=uuid4(),
            project_id=project.id,
            workflow_id=parent.run.workflow_id,
        ) == ([], [], False)


async def test_project_history_hides_private_child_from_other_project_member(
    engine: AsyncEngine,
) -> None:
    entry = NodeInstance(
        id=uuid4(),
        definition_id="core.input",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry,))
    parent = await seed_run(engine, graph)
    child = await seed_run(engine, graph, member=(parent.principal, parent.org))
    grandchild = await seed_run(engine, graph, member=(parent.principal, parent.org))
    async with parent.factory.begin() as db:
        for seeded in (parent, child, grandchild):
            await run_repo.update_run(db, run=seeded.run, update_data={"mode": "real"})
        project = await project_repo.create(
            db,
            organization_id=parent.org.id,
            owner_user_id=parent.principal.id,
            name="Visible game",
            description="Trial",
            instructions="",
            default_agent_id=None,
            backend="state",
            visibility="org",
        )
        viewer = User(
            id=uuid4(), email=f"{uuid4().hex}@example.com", hashed_password="x", is_active=True
        )
        db.add(viewer)
        await db.flush()
        db.add(
            OrganizationMember(
                id=uuid4(),
                organization_id=parent.org.id,
                user_id=viewer.id,
                role=OrgRoleName.MEMBER.value,
            )
        )
        root_workflow = await db.get(Workflow, parent.run.workflow_id)
        assert root_workflow is not None
        root_workflow.visibility = "org"
        root_workflow.current_version_id = uuid4()
        root_workflow.live_triggers = ["trigger.manual"]
        grandchild_workflow = await db.get(Workflow, grandchild.run.workflow_id)
        assert grandchild_workflow is not None
        grandchild_workflow.visibility = "org"
        db.add(
            ProjectResource(
                project_id=project.id,
                workflow_id=root_workflow.id,
                is_entrypoint=True,
            )
        )
        await run_repo.update_run(db, run=parent.run, update_data={"project_id": project.id})
        await run_repo.update_run(
            db,
            run=child.run,
            update_data={
                "project_id": project.id,
                "root_run_id": parent.run.id,
                "causation_run_id": parent.run.id,
            },
        )
        await run_repo.update_run(
            db,
            run=grandchild.run,
            update_data={
                "project_id": project.id,
                "root_run_id": parent.run.id,
                "causation_run_id": child.run.id,
            },
        )
    ctx = AuthContext(
        user_id=viewer.id,
        organization_id=parent.org.id,
        role=OrgRoleName.MEMBER,
    )
    async with parent.factory.begin() as db:
        view = await ProjectResourceService(db).project_workflow(ctx, project.id)
        assert view is not None
        assert view.run_ids == [parent.run.id]
        assert [run.id for run in view.runs] == [parent.run.id]
        assert view.truncated is False
        tasks = await ProjectResourceService(db).project_workflow_runs(ctx, project.id)
        assert tasks.total == 1 and tasks.items[0].id == parent.run.id
        assert tasks.items[0].children == []
        await run_repo.update_run(db, run=parent.run, update_data={"status": "succeeded"})
    async with parent.factory.begin() as db:
        assert (await ProjectResourceService(db).project_workflow_runs(ctx, project.id)).total == 0
        history = await ProjectResourceService(db).project_workflow_runs(
            ctx, project.id, view="history"
        )
        assert history.total == 1 and history.items[0].children == []


async def test_formal_project_tasks_group_native_children_and_hide_tests(
    engine: AsyncEngine,
) -> None:
    entry = NodeInstance(
        id=uuid4(),
        definition_id="core.input",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry,))
    root = await seed_run(engine, graph)
    member = root.principal, root.org
    child, probe, other, newer = [await seed_run(engine, graph, member=member) for _ in range(4)]
    async with root.factory.begin() as db:
        project = await project_repo.create(
            db,
            organization_id=root.org.id,
            owner_user_id=root.principal.id,
            name="Trials",
            description="",
            instructions="",
            default_agent_id=None,
            backend="state",
            visibility="private",
        )
        second = await project_repo.create(
            db,
            organization_id=root.org.id,
            owner_user_id=root.principal.id,
            name="Different project",
            description="",
            instructions="",
            default_agent_id=None,
            backend="state",
            visibility="private",
        )
        conversation = Conversation(
            id=uuid4(),
            organization_id=root.org.id,
            user_id=root.principal.id,
            project_id=project.id,
        )
        db.add(conversation)
        await db.flush()
        await run_repo.update_run(
            db,
            run=root.run,
            update_data={
                "mode": "real",
                "project_id": project.id,
                "status": "succeeded",
                "source_conversation_id": conversation.id,
            },
        )
        await run_repo.update_run(
            db,
            run=child.run,
            update_data={
                "mode": "real",
                "project_id": project.id,
                "root_run_id": root.run.id,
                "causation_run_id": root.run.id,
                "depth": 1,
                "status": "waiting_approval",
                "source_conversation_id": conversation.id,
            },
        )
        await run_repo.update_run(db, run=probe.run, update_data={"project_id": project.id})
        await run_repo.update_run(
            db, run=other.run, update_data={"mode": "real", "project_id": second.id}
        )
        await run_repo.update_run(
            db, run=newer.run, update_data={"mode": "real", "project_id": project.id}
        )
        node_run = (
            await db.execute(select(NodeRun).where(NodeRun.workflow_run_id == child.run.id))
        ).scalar_one()
        await approval_repo.create(
            db,
            organization_id=root.org.id,
            workflow_id=child.run.workflow_id,
            workflow_run_id=child.run.id,
            node_run_id=node_run.id,
            title="Confirm trial",
            details=None,
            approver_user_ids=[root.principal.id],
            expires_at=None,
        )
    async with root.factory.begin() as db:
        service = ProjectResourceService(db)
        current = await service.project_workflow_runs(root.ctx, project.id, limit=1)
        assert current.total == 2
        (task,) = current.items
        assert (task.id, task.workflow_id, task.pending_action) == (
            root.run.id,
            root.run.workflow_id,
            "approval",
        )
        assert task.source_conversation_id == conversation.id and task.can_open_conversation
        (called,) = task.children
        assert (called.id, called.root_run_id, called.pending_action) == (
            child.run.id,
            root.run.id,
            "approval",
        )
        assert called.children == []
        assert (
            await service.project_workflow_runs(root.ctx, project.id, view="history")
        ).total == 0
        assert (await service.project_workflow_runs(root.ctx, project.id, skip=1)).items[
            0
        ].id == newer.run.id
        assert (await service.project_workflow_runs(root.ctx, second.id)).items[
            0
        ].id == other.run.id
        await run_repo.update_run(db, run=child.run, update_data={"status": "succeeded"})
    async with root.factory.begin() as db:
        history = await ProjectResourceService(db).project_workflow_runs(
            root.ctx, project.id, view="history"
        )
        assert history.total == 1 and history.items[0].id == root.run.id
        assert history.items[0].pending_action is None
        assert (await ProjectResourceService(db).project_workflow_runs(root.ctx, project.id)).items[
            0
        ].id == newer.run.id
        await run_repo.update_run(db, run=newer.run, update_data={"public_origin": True})
    async with root.factory.begin() as db:
        service = ProjectResourceService(db)
        restricted = AuthContext(
            user_id=root.principal.id,
            organization_id=root.org.id,
            role="owner",
            api_key_id=uuid4(),
            key_scopes=frozenset({Perm.PROJECTS_VIEW}),
        )
        assert (await service.project_workflow_runs(restricted, project.id)).total == 0
        allowed = AuthContext(
            user_id=root.principal.id,
            organization_id=root.org.id,
            role="owner",
            api_key_id=uuid4(),
            key_scopes=frozenset({Perm.PROJECTS_VIEW, Perm.WORKFLOWS_VIEW}),
        )
        (task,) = (await service.project_workflow_runs(allowed, project.id)).items
        assert task.id == newer.run.id and not task.can_open_conversation
        assert task.source_conversation_id is None
        assert "input" not in task.model_dump() and "output" not in task.model_dump()
