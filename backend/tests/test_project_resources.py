"""Linking resources never widens their audience or copies their definition."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.core.exceptions import BadRequestError, NotFoundError
from app.core.permissions import AuthContext, OrgRoleName
from app.db.models.agent import Agent
from app.db.models.artifact import Artifact
from app.db.models.project_resource import ProjectResource
from app.db.models.project_resource import ProjectResourceKind as Kind
from app.db.models.workflow import Workflow, WorkflowStatus
from app.schemas.project_resource import ProjectResourceRef, ProjectWorkflowStart
from app.services import project_resources as module
from app.services.project_resources import ProjectResourceService
from app.workflows.graph.model import NodeInstance, NodePosition, WorkflowGraph

pytestmark = [pytest.mark.anyio, pytest.mark.security]


@pytest.fixture
def setup(monkeypatch):
    ctx = AuthContext(user_id=uuid4(), organization_id=uuid4(), role=OrgRoleName.OWNER)
    project_id = uuid4()
    service = ProjectResourceService(AsyncMock())
    monkeypatch.setattr(service.projects, "get", AsyncMock())
    repo = MagicMock()
    for method in (
        "list_resources",
        "get_resource",
        "member_ids",
        "add",
        "remove",
        "set_entrypoint",
    ):
        setattr(repo, method, AsyncMock())
    repo.list_resources.return_value = []
    monkeypatch.setattr(module, "resource_repo", repo)
    monkeypatch.setattr(module, "accessible_ids", AsyncMock(return_value=set()))
    monkeypatch.setattr(module, "resolve_access", AsyncMock(return_value=True))
    return service, ctx, project_id, repo


async def test_visible_resources_search_and_apps_without_description(setup, monkeypatch):
    service, ctx, project_id, repo = setup
    agent = Agent(
        id=uuid4(),
        name="Research",
        slug="research",
        description="Market analysis",
        avatar_color=3,
        avatar_url="private-picture",
    )
    app = Artifact(id=uuid4(), name="dashboard", title="Sales dashboard")
    hidden = Agent(id=uuid4(), name="Private", description="Secret")
    links = [(ProjectResource(is_entrypoint=False), row) for row in (agent, hidden)]
    repo.list_resources.side_effect = [links, [], [(ProjectResource(is_entrypoint=False), app)], []]
    monkeypatch.setattr(
        module, "accessible_ids", AsyncMock(side_effect=[{agent.id}, set(), {app.id}, set()])
    )
    result = await service.list_resources(ctx, project_id, search="research")
    assert [item.resource_id for item in result.items] == [agent.id]
    assert result.total == 1
    assert result.items[0].slug == "research"
    assert result.items[0].has_avatar is True
    assert result.items[0].avatar_color == 3
    assert "private-picture" not in result.model_dump_json()
    repo.list_resources.side_effect = [[], [], [(ProjectResource(is_entrypoint=False), app)], []]
    monkeypatch.setattr(module, "accessible_ids", AsyncMock(return_value={app.id}))
    result = await service.list_resources(ctx, project_id)
    assert result.items[0].description is None
    assert result.items[0].name == "Sales dashboard"
    assert result.items[0].slug is None
    assert result.items[0].has_avatar is False


async def test_project_access_is_checked_before_any_member_query(setup):
    service, ctx, project_id, repo = setup
    service.projects.get.side_effect = NotFoundError(message="Project not found")
    with pytest.raises(NotFoundError):
        await service.member_ids(ctx, project_id, Kind.AGENT)
    repo.member_ids.assert_not_awaited()


async def test_member_ids_do_not_replace_the_registry_permission_filter(setup):
    service, ctx, project_id, repo = setup
    repo.member_ids.return_value = [uuid4()]
    assert await service.member_ids(ctx, project_id, Kind.AGENT) == repo.member_ids.return_value
    assert repo.member_ids.await_args.kwargs["organization_id"] == ctx.organization_id


@pytest.mark.parametrize("missing", [True, False])
async def test_add_validates_entire_batch_before_writing(setup, monkeypatch, missing):
    service, ctx, project_id, repo = setup
    agent = Agent(id=uuid4(), name="Visible")
    repo.get_resource.side_effect = [agent, None if missing else agent]
    monkeypatch.setattr(module, "resolve_access", AsyncMock(side_effect=[True, False]))
    refs = [ProjectResourceRef(kind=Kind.AGENT, resource_id=uuid4()) for _ in range(2)]
    with pytest.raises(NotFoundError):
        await service.add(ctx, project_id, refs)
    repo.add.assert_not_awaited()
    assert repo.get_resource.await_args.kwargs["organization_id"] == ctx.organization_id


async def test_add_and_remove_change_links_only(setup):
    service, ctx, project_id, repo = setup
    repo.get_resource.return_value = Agent(id=uuid4(), name="Existing")
    ref = ProjectResourceRef(kind=Kind.AGENT, resource_id=uuid4())
    assert (await service.add(ctx, project_id, [ref])).total == 0
    repo.add.assert_awaited_once_with(
        service.db, project_id=project_id, kind=ref.kind, resource_id=ref.resource_id
    )
    await service.remove(ctx, project_id, ref)
    repo.remove.assert_awaited_once()
    service.projects.get.assert_any_await(ctx, project_id, perm=module.Perm.PROJECTS_EDIT)


async def test_entrypoint_requires_a_visible_linked_workflow(setup, monkeypatch):
    service, ctx, project_id, repo = setup
    with pytest.raises(BadRequestError):
        await service.set_entrypoint(ctx, project_id, uuid4())
    repo.set_entrypoint.assert_not_awaited()
    workflow_id = uuid4()
    listing = module.ProjectResourceList(
        items=[
            module.ProjectResourceRead(
                kind=Kind.WORKFLOW, resource_id=workflow_id, name="Main", is_entrypoint=False
            )
        ],
        total=1,
    )
    monkeypatch.setattr(service, "list_resources", AsyncMock(return_value=listing))
    assert await service.set_entrypoint(ctx, project_id, workflow_id) == listing
    await service.set_entrypoint(ctx, project_id, None)
    assert repo.set_entrypoint.await_args.kwargs["workflow_id"] is None


async def test_project_entrypoint_runs_include_waiting_children_and_start_with_route_project(
    setup, monkeypatch
):
    service, ctx, project_id, repo = setup
    workflow = Workflow(
        id=uuid4(),
        name="01 Product intake",
        status=WorkflowStatus.PUBLISHED.value,
        current_version_id=uuid4(),
        live_triggers=["trigger.manual"],
    )
    repo.list_resources.return_value = [(ProjectResource(is_entrypoint=True), workflow)]
    root_id, child_id = uuid4(), uuid4()
    now = datetime.now(UTC)
    root = SimpleNamespace(
        id=root_id,
        workflow_id=workflow.id,
        workflow_version_id=workflow.current_version_id,
        root_run_id=root_id,
        causation_run_id=None,
        depth=0,
        status="running",
        triggered_by="api",
        created_at=now,
    )
    child = SimpleNamespace(
        id=child_id,
        workflow_id=uuid4(),
        workflow_version_id=uuid4(),
        root_run_id=root_id,
        causation_run_id=root_id,
        depth=1,
        status="waiting_approval",
        triggered_by="workflow",
        created_at=now,
    )
    listing = AsyncMock(return_value=([root], [root, child], False))
    monkeypatch.setattr(
        module,
        "workflow_run_repo",
        SimpleNamespace(
            list_project_entrypoint_runs=listing,
            workflows_for_runs=AsyncMock(return_value={root_id: workflow, child_id: workflow}),
        ),
    )
    monkeypatch.setattr(module, "accessible_ids", AsyncMock(return_value={workflow.id}))
    monkeypatch.setattr(module, "can_read_workflow_task", AsyncMock(return_value=True))
    entry = NodeInstance(
        id=uuid4(),
        definition_id="trigger.manual",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    api_entry = NodeInstance(
        id=uuid4(),
        definition_id="core.input",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    graph = WorkflowGraph(entry_node_id=api_entry.id, nodes=(api_entry, entry))
    monkeypatch.setattr(
        module,
        "workflow_repo",
        SimpleNamespace(
            get_version=AsyncMock(return_value=SimpleNamespace(graph=graph.model_dump(mode="json")))
        ),
    )
    started = object()
    native = SimpleNamespace(start=AsyncMock(return_value=started))
    monkeypatch.setattr(module, "WorkflowExecutionService", lambda _db: native)

    view = await service.project_workflow(ctx, project_id)
    assert view is not None
    assert view.id == workflow.id and view.run_ids == [root_id]
    assert view.can_start and view.supports_brief_form
    assert [run.id for run in view.runs] == [root_id, child_id]
    assert view.runs[1].status.value == "waiting_approval"
    listing.assert_awaited_once_with(
        service.db,
        organization_id=ctx.organization_id,
        project_id=project_id,
        workflow_id=workflow.id,
    )
    assert (
        await service.start_project_workflow(
            ctx, project_id, ProjectWorkflowStart(brief="Original game idea")
        )
        is started
    )
    assert native.start.await_args.kwargs["run_input"] == {
        "project_id": str(project_id),
        "brief": "Original game idea",
        "reference": "",
    }
    assert native.start.await_args.kwargs["project_id"] == project_id
    assert native.start.await_args.kwargs["entry_node_id"] == entry.id
    service.projects.get.assert_any_await(ctx, project_id, perm=module.Perm.PROJECTS_USE)
    assert repo.list_resources.await_args.kwargs["organization_id"] == ctx.organization_id


@pytest.mark.parametrize(
    ("config", "allowed", "can_start", "supports_brief"),
    [
        (
            {
                "input_schema": {
                    "type": "object",
                    "properties": {"brief": {"type": "string"}, "reference": {}},
                    "required": ["brief"],
                }
            },
            True,
            True,
            True,
        ),
        ({"fields": [{"name": "idea"}]}, True, True, True),
        ({"fields": [{"name": "project"}, {"name": "idea"}]}, True, True, False),
        ({"fields": [{"name": "count", "type": "integer"}]}, True, True, False),
        ({"fields": [{"name": "brief"}]}, False, False, True),
        (None, True, False, False),
    ],
)
async def test_project_workflow_reports_authority_separately_from_brief_support(
    setup, monkeypatch, config, allowed, can_start, supports_brief
):
    service, ctx, project_id, repo = setup
    workflow = Workflow(
        id=uuid4(),
        name="01 Product intake",
        status=WorkflowStatus.PUBLISHED.value,
        current_version_id=uuid4(),
        live_triggers=["trigger.manual"],
    )
    repo.list_resources.return_value = [(ProjectResource(is_entrypoint=True), workflow)]
    version = None
    if config is not None:
        entry = NodeInstance(
            id=uuid4(),
            definition_id="trigger.manual",
            definition_version=1,
            config=config,
            layout=NodePosition(x=0, y=0),
        )
        graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry,))
        version = SimpleNamespace(graph=graph.model_dump(mode="json"))
    monkeypatch.setattr(module.workflow_repo, "get_version", AsyncMock(return_value=version))
    monkeypatch.setattr(
        module.workflow_run_repo,
        "list_project_entrypoint_runs",
        AsyncMock(return_value=([], [], False)),
    )
    permission = AsyncMock(
        side_effect=lambda _db, _ctx, _row, perm, **_kw: (
            allowed if perm == module.Perm.WORKFLOWS_RUN else True
        )
    )
    monkeypatch.setattr(module, "resolve_access", permission)

    result = await service.project_workflow(ctx, project_id)
    assert result is not None
    assert result.can_start is can_start
    assert result.supports_brief_form is supports_brief


async def test_hidden_or_missing_entrypoint_cannot_be_run_from_project(setup, monkeypatch):
    service, ctx, project_id, repo = setup
    native = SimpleNamespace(start=AsyncMock())
    monkeypatch.setattr(module, "WorkflowExecutionService", lambda _db: native)
    assert await service.project_workflow(ctx, project_id) is None
    with pytest.raises(NotFoundError):
        await service.start_project_workflow(ctx, project_id, ProjectWorkflowStart(brief="Idea"))
    native.start.assert_not_awaited()
    api_only = Workflow(
        id=uuid4(),
        name="API only",
        status=WorkflowStatus.PUBLISHED.value,
        current_version_id=uuid4(),
        live_triggers=["core.input"],
    )
    repo.list_resources.return_value = [(ProjectResource(is_entrypoint=True), api_only)]
    assert await service.project_workflow(ctx, project_id) is None
    with pytest.raises(NotFoundError):
        await service.start_project_workflow(ctx, project_id, ProjectWorkflowStart(brief="Idea"))
    workflow = Workflow(
        id=uuid4(),
        name="Private",
        status=WorkflowStatus.PUBLISHED.value,
        current_version_id=uuid4(),
        live_triggers=["trigger.manual"],
    )
    repo.list_resources.return_value = [(ProjectResource(is_entrypoint=True), workflow)]
    monkeypatch.setattr(module, "resolve_access", AsyncMock(return_value=False))
    assert await service.project_workflow(ctx, project_id) is None
    with pytest.raises(NotFoundError):
        await service.start_project_workflow(ctx, project_id, ProjectWorkflowStart(brief="Idea"))
    native.start.assert_not_awaited()


@pytest.mark.parametrize(
    ("version_exists", "error", "message"),
    [
        (False, NotFoundError, "Project workflow version not found"),
        (True, BadRequestError, "Project workflow has no manual entry"),
    ],
)
async def test_project_launch_refuses_stale_manual_entry_before_admission(
    setup, monkeypatch, version_exists, error, message
):
    service, ctx, project_id, repo = setup
    workflow = Workflow(
        id=uuid4(),
        name="Previously published manual workflow",
        status=WorkflowStatus.PUBLISHED.value,
        current_version_id=uuid4(),
        live_triggers=["trigger.manual"],
    )
    repo.list_resources.return_value = [(ProjectResource(is_entrypoint=True), workflow)]
    api_entry = NodeInstance(
        id=uuid4(),
        definition_id="core.input",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    api_graph = WorkflowGraph(entry_node_id=api_entry.id, nodes=(api_entry,))
    version = SimpleNamespace(graph=api_graph.model_dump(mode="json")) if version_exists else None
    monkeypatch.setattr(module.workflow_repo, "get_version", AsyncMock(return_value=version))
    native = SimpleNamespace(start=AsyncMock())
    monkeypatch.setattr(module, "WorkflowExecutionService", lambda _db: native)

    with pytest.raises(error, match=message):
        await service.start_project_workflow(ctx, project_id, ProjectWorkflowStart(brief="Idea"))
    native.start.assert_not_awaited()


def test_project_start_adapts_declared_manual_fields_without_injecting_extras():
    from app.workflows.nodes.core_input._handler import TriggerInputConfig

    project_id = uuid4()
    data = ProjectWorkflowStart(brief="Game idea", reference="Notes")
    for fields, expected in [
        ([{"name": "prompt"}], {"prompt": "Game idea"}),
        ([{"name": "brief"}], {"brief": "Game idea"}),
        (
            [{"name": "project_id"}, {"name": "brief"}],
            {"project_id": str(project_id), "brief": "Game idea"},
        ),
    ]:
        config = TriggerInputConfig.model_validate({"fields": fields})
        assert ProjectResourceService._project_start_input(config, project_id, data) == expected
    config = TriggerInputConfig.model_validate({"fields": [{"name": "count", "type": "integer"}]})
    with pytest.raises(BadRequestError, match="cannot supply"):
        ProjectResourceService._project_start_input(config, project_id, data)
    schema = TriggerInputConfig.model_validate(
        {
            "input_schema": {
                "type": "object",
                "properties": {"brief": {"type": "string"}, "reference": {}},
                "required": ["brief"],
                "additionalProperties": False,
            }
        }
    )
    assert ProjectResourceService._project_start_input(schema, project_id, data) == {
        "brief": "Game idea",
        "reference": "Notes",
    }


def test_model_representation():
    assert "ProjectResource" in repr(ProjectResource(id=uuid4(), project_id=uuid4()))


async def test_readiness_rejects_over_fifty_members_before_checking_their_resources(setup):
    service, ctx, project_id, _ = setup
    with pytest.raises(BadRequestError, match="Choose between 1 and 50 members"):
        await service.readiness(ctx, project_id, user_ids=[uuid4() for _ in range(51)])
    service.projects.get.assert_awaited_once_with(ctx, project_id)
