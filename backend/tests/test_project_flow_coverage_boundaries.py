"""Project-flow HTTP contracts and the persistence boundary for milestone evidence."""

from collections.abc import AsyncIterator
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_auth_context, get_project_flow_service, limit_workflow_run
from app.api.exception_handlers import register_exception_handlers
from app.api.routes.v1.project_flows import router
from app.core.exceptions import NotFoundError
from app.core.permissions import AuthContext
from app.db.models.project_flow import DeliverableVersion, FlowNode, ProjectFlow, ReviewDecision
from app.repositories import project_flow as repo
from app.schemas.project_flow import (
    BuildSignoffCreate,
    DeliverableVersionCreate,
    ExecutionStart,
    MilestoneWorkflowStart,
    ReviewDecisionCreate,
)
from app.services.project_flow import ProjectFlowService

pytestmark = pytest.mark.anyio


@pytest.fixture
def owner() -> AuthContext:
    return AuthContext(user_id=uuid4(), organization_id=uuid4(), role="owner")


@pytest.fixture
def service() -> AsyncMock:
    return AsyncMock(spec=ProjectFlowService)


@pytest.fixture
async def flow_http(owner: AuthContext, service: AsyncMock) -> AsyncIterator[AsyncClient]:
    app = FastAPI()
    app.include_router(router, prefix="/projects")
    register_exception_handlers(app)
    app.dependency_overrides[get_auth_context] = lambda: owner
    app.dependency_overrides[get_project_flow_service] = lambda: service
    app.dependency_overrides[limit_workflow_run] = lambda: None
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


async def test_project_flow_lifecycle_through_http(
    flow_http: AsyncClient, service: AsyncMock, owner: AuthContext
) -> None:
    project, item = uuid4(), uuid4()
    path = f"/projects/{project}/flow"
    stage = f"{path}/nodes/production"
    flow = {
        "id": str(uuid4()),
        "project_id": str(project),
        "template_key": "mobile-game",
        "template_version": 1,
        "nodes": [],
    }
    service.read.return_value = None
    response = await flow_http.get(path)
    assert response.status_code == 200 and response.json() is None
    service.read.assert_awaited_once_with(owner, project, include_pending_build=True)

    service.initialize.return_value = flow
    response = await flow_http.post(path, json={})
    assert response.status_code == 201 and response.json() == flow
    service.initialize.assert_awaited_once_with(owner, project, "mobile-game")

    service.open_discussion.return_value = flow
    response = await flow_http.post(f"{stage}/discussion", json={"title": "Playtest"})
    assert response.status_code == 200 and response.json() == flow
    service.open_discussion.assert_awaited_once_with(owner, project, "production", "Playtest")

    service.add_deliverable.return_value = flow
    candidate = {"kind": "build", "version": "v1", "expected_node_revision": 1}
    response = await flow_http.post(f"{stage}/deliverables", json=candidate)
    assert response.status_code == 201 and response.json() == flow
    service.add_deliverable.assert_awaited_once_with(
        owner, project, "production", DeliverableVersionCreate.model_validate(candidate)
    )

    service.decide.return_value = flow
    decision = {
        "dimension": "overall",
        "verdict": "returned",
        "note": "Retry on device",
        "expected_node_revision": 2,
    }
    response = await flow_http.post(f"{stage}/deliverables/{item}/decisions", json=decision)
    assert response.status_code == 201 and response.json() == flow
    service.decide.assert_awaited_once_with(
        owner, project, "production", item, ReviewDecisionCreate.model_validate(decision)
    )

    service.signoff_build.return_value = flow
    signature = {"build_sha256": "a" * 64, "expected_node_revision": 3}
    assert (
        await flow_http.post(f"{stage}/executions/invalid/sign-off", json=signature)
    ).status_code == 422
    service.signoff_build.assert_not_awaited()
    run = f"agenticos-{uuid4()}"
    response = await flow_http.post(f"{stage}/executions/{run}/sign-off", json=signature)
    assert response.status_code == 200 and response.json() == flow
    service.signoff_build.assert_awaited_once_with(
        owner, project, run, BuildSignoffCreate.model_validate(signature)
    )


async def test_milestone_api_binds_the_project_and_reports_unavailable_workflows(
    flow_http: AsyncClient, service: AsyncMock, owner: AuthContext
) -> None:
    project, workflow = uuid4(), uuid4()
    path = f"/projects/{project}/flow/nodes/production"
    binding = {
        "project_id": str(project),
        "project_name": "Prototype",
        "workflow_id": str(workflow),
        "workflow_name": "Build",
    }
    service.workflow_project_bindings.return_value = [binding]
    response = await flow_http.get("/projects/flow/workflow-bindings")
    assert response.status_code == 200 and response.json() == [binding]
    service.workflow_project_bindings.assert_awaited_once_with(owner)

    milestone = {"id": str(workflow), "name": "Build", "run_ids": [], "can_start": False}
    service.milestone_workflow.return_value = milestone
    response = await flow_http.get(f"{path}/workflow")
    assert response.status_code == 200 and response.json() == milestone
    assert response.json()["can_start"] is False
    service.milestone_workflow.assert_awaited_once_with(owner, project, "production")
    service.start_milestone_workflow.assert_not_awaited()

    service.start_milestone_workflow.side_effect = NotFoundError(
        message="Workflow is unavailable", details={"workflow_id": str(workflow)}
    )
    response = await flow_http.post(f"{path}/workflow", json={"brief": "Build v1"})
    assert response.status_code == 404 and response.json()["error"]["details"][
        "workflow_id"
    ] == str(workflow)
    service.start_milestone_workflow.assert_awaited_once_with(
        owner, project, "production", MilestoneWorkflowStart(brief="Build v1")
    )

    service.executions.return_value = {"enabled": True, "runs": []}
    response = await flow_http.get(f"{path}/executions")
    assert response.status_code == 200 and response.json() == {"enabled": True, "runs": []}
    service.executions.assert_awaited_once_with(owner, project, "production")

    data = {"objective": "Build v1", "input_versions": {"review/art": str(uuid4())}}
    receipt = {**data, "id": "run", "external_id": "work-1", "status": "queued"}
    service.start_execution.return_value = receipt
    response = await flow_http.post(f"{path}/executions", json=data)
    assert response.status_code == 200 and response.json()["external_id"] == "work-1"
    service.start_execution.assert_awaited_once_with(
        owner, project, "production", ExecutionStart.model_validate(data)
    )


async def test_repository_preserves_evidence_and_serializes_appended_receipts() -> None:
    db = MagicMock(spec=AsyncSession)
    org, project, user, chat = uuid4(), uuid4(), uuid4(), uuid4()
    flow = await repo.create_flow(db, organization_id=org, project_id=project)
    assert (flow.organization_id, flow.project_id, flow.template_key, flow.template_version) == (
        org,
        project,
        "mobile-game",
        1,
    )
    flow.id = uuid4()
    node = await repo.create_node(
        db,
        organization_id=org,
        flow_id=flow.id,
        key="review",
        position=3,
        required_inputs=["prototype"],
    )
    node.id = uuid4()
    assert (
        node.flow_id,
        node.organization_id,
        node.position,
        node.required_inputs,
        node.revision,
    ) == (flow.id, org, 3, ["prototype"], 0)
    await repo.bind_discussion(db, node=node, conversation_id=chat)
    assert node.conversation_id == chat

    receipts: list[dict[str, object]] = [{"id": "first"}]

    def load_locked_receipts(
        row: FlowNode, *, attribute_names: list[str], with_for_update: bool
    ) -> None:
        assert row is node and attribute_names == ["executions"] and with_for_update is True
        row.executions = receipts

    db.refresh.side_effect = load_locked_receipts
    await repo.append_execution(db, node=node, receipt={"id": "next"})
    assert node.executions == [{"id": "first"}, {"id": "next"}] and receipts == [{"id": "first"}]
    db.refresh.side_effect = None

    refs = {"prototype/playable": str(uuid4())}
    created: list[DeliverableVersion] = []
    for message, source, expected in [
        (None, None, "manual"),
        (uuid4(), None, "discussion"),
        (None, "workbench", "workbench"),
    ]:
        item = await repo.create_deliverable(
            db,
            organization_id=org,
            node=node,
            kind="art_review",
            version="v1",
            reference_url=None,
            external_task_id=None,
            input_versions=refs,
            created_by_user_id=user,
            source_message_id=message,
            summary="Playable",
            source=source,
        )
        assert (
            item.organization_id,
            item.node_id,
            item.created_by_user_id,
            item.source,
            item.source_message_id,
            item.input_versions,
        ) == (org, node.id, user, expected, message, refs)
        created.append(item)
    assert node.revision == len(created)
    item = created[-1]
    item.id = uuid4()
    decision = await repo.create_decision(
        db,
        organization_id=org,
        node=node,
        deliverable_id=item.id,
        dimension="art",
        verdict="accepted",
        note="Ready",
        reviewer_user_id=user,
    )
    assert (
        decision.deliverable_id,
        decision.organization_id,
        decision.reviewer_user_id,
        decision.note,
    ) == (item.id, org, user, "Ready")
    assert node.revision == len(created) + 1
    assert [args.args[0] for args in db.add.call_args_list] == [flow, node, *created, decision]
    assert db.flush.await_count == 2 + 2 + len(created) + 1
    db.commit.assert_not_awaited()

    assert repr(flow) == f"<ProjectFlow(id={flow.id}, project_id={project})>"
    assert repr(node) == f"<FlowNode(id={node.id}, key='review')>"
    assert repr(item) == f"<DeliverableVersion(id={item.id}, version='v1')>"
    assert repr(decision) == f"<ReviewDecision(id={decision.id}, verdict='accepted')>"


async def test_repository_scopes_project_node_and_evidence_queries() -> None:
    db = MagicMock(spec=AsyncSession)
    org, project, flow_id, node_id, item_id = (uuid4() for _ in range(5))
    result = MagicMock()
    db.execute.return_value = result
    result.scalar_one_or_none.return_value = None
    assert await repo.get_flow(db, organization_id=org, project_id=project) is None
    assert db.execute.await_args.args[0].compare(
        select(ProjectFlow).where(
            ProjectFlow.organization_id == org, ProjectFlow.project_id == project
        )
    )

    node = FlowNode(id=node_id, flow_id=flow_id, organization_id=org)
    result.scalars.return_value.all.return_value = [node]
    assert await repo.nodes(db, organization_id=org, flow_id=flow_id) == [node]
    assert db.execute.await_args.args[0].compare(
        select(FlowNode)
        .where(FlowNode.organization_id == org, FlowNode.flow_id == flow_id)
        .order_by(FlowNode.position)
    )

    db.execute.reset_mock()
    assert await repo.deliverables(db, organization_id=org, node_ids=[]) == []
    assert await repo.decisions(db, organization_id=org, deliverable_ids=[]) == []
    db.execute.assert_not_awaited()

    item = DeliverableVersion(id=item_id, node_id=node_id, organization_id=org)
    result.scalars.return_value.all.return_value = [item]
    assert await repo.deliverables(db, organization_id=org, node_ids=[node_id]) == [item]
    assert db.execute.await_args.args[0].compare(
        select(DeliverableVersion)
        .where(DeliverableVersion.organization_id == org, DeliverableVersion.node_id.in_([node_id]))
        .order_by(DeliverableVersion.created_at, DeliverableVersion.id)
    )

    decision = ReviewDecision(deliverable_id=item_id, organization_id=org)
    result.scalars.return_value.all.return_value = [decision]
    assert await repo.decisions(db, organization_id=org, deliverable_ids=[item_id]) == [decision]
    assert db.execute.await_args.args[0].compare(
        select(ReviewDecision).where(
            ReviewDecision.organization_id == org, ReviewDecision.deliverable_id.in_([item_id])
        )
    )
