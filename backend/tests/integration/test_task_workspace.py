"""Project task workspaces retain durable task authority and workflow rounds."""

import asyncio
import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.api import deps
from app.core.config import settings
from app.core.exceptions import ConflictError, NotFoundError
from app.core.permissions import AuthContext, OrgRoleName, Perm
from app.db.models.background_job import BackgroundJob
from app.db.models.conversation import Conversation
from app.db.models.organization import Organization, OrganizationMember
from app.db.models.project import Project
from app.db.models.project_resource import ProjectResource
from app.db.models.task_board import TaskBoard, TaskLink, TaskWorkflowRunLink
from app.db.models.user import User
from app.db.models.workflow import Workflow, WorkflowStatus, WorkflowVersion
from app.db.models.workflow_run import WorkflowRun
from app.main import app
from app.repositories import task as task_repo
from app.repositories import workflow as workflow_repo
from app.schemas.task import (
    ProjectTaskCreate,
    TaskCreate,
    TaskFields,
    TaskUpdate,
    TaskWorkflowStart,
)
from app.services.task_workspace import TaskWorkspaceService
from app.services.tasks import TaskService
from app.services.virtual_tables import VirtualTableService
from app.services.workflow_execution.exceptions import WorkflowNotRunnableError
from app.workflows.graph.model import NodeInstance, NodePosition, WorkflowGraph

pytestmark = pytest.mark.anyio


async def _world(db: AsyncSession) -> tuple[AuthContext, Project, User]:
    user = User(email=f"{uuid4()}@example.com", hashed_password="x", full_name="Owner")
    db.add(user)
    await db.flush()
    org = Organization(name="Tasks", slug=f"tasks-{uuid4().hex}", created_by_user_id=user.id)
    db.add(org)
    await db.flush()
    db.add(OrganizationMember(organization_id=org.id, user_id=user.id, role="owner"))
    project = Project(organization_id=org.id, owner_user_id=user.id, name="Launch", backend="state")
    db.add(project)
    await db.flush()
    return (
        AuthContext(user_id=user.id, organization_id=org.id, role=OrgRoleName.OWNER),
        project,
        user,
    )


async def _workflow(
    db: AsyncSession, ctx: AuthContext, project: Project, *, entry_definition: str = "debug.echo"
) -> Workflow:
    entry = NodeInstance(
        id=uuid4(),
        definition_id=entry_definition,
        definition_version=1,
        config={"message": "hi"},
        layout=NodePosition(x=0, y=0),
    )
    graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry,)).model_dump(mode="json")
    workflow = Workflow(
        organization_id=ctx.organization_id,
        owner_user_id=ctx.user_id,
        slug=f"wf-{uuid4().hex[:8]}",
        name="Echo once",
        status=WorkflowStatus.PUBLISHED.value,
        draft_graph=graph,
    )
    db.add(workflow)
    await db.flush()
    version = WorkflowVersion(
        workflow_id=workflow.id, organization_id=ctx.organization_id, version=1, graph=graph
    )
    db.add(version)
    await db.flush()
    workflow.current_version_id = version.id
    db.add(ProjectResource(project_id=project.id, workflow_id=workflow.id))
    await db.flush()
    return workflow


async def test_board_read_does_not_create_and_workspace_conversation_is_stable(
    db: AsyncSession,
) -> None:
    ctx, project, user = await _world(db)
    service = TaskWorkspaceService(db)
    empty = await service.board(ctx, project.id, skip=0, limit=50)
    assert empty.board is None and empty.items == [] and empty.can_create
    assert await db.scalar(select(func.count()).select_from(TaskBoard)) == 0

    source = Conversation(
        organization_id=ctx.organization_id, user_id=user.id, title="Source evidence"
    )
    db.add(source)
    await db.flush()
    task = await service.create(
        ctx,
        project.id,
        ProjectTaskCreate(
            title="Prepare release",
            description="Review Q3",
            external_id="release-q3",
            source_conversation_id=source.id,
        ),
    )
    again = await service.create(
        ctx,
        project.id,
        ProjectTaskCreate(
            title="Prepare release", external_id="release-q3", source_conversation_id=source.id
        ),
    )
    assert again.id == task.id
    assert task.scope == "project" and task.next_actor == "user"
    assert task.assignee_agent_id is None and task.status == "planned"
    assert task.conversation_id is None
    page = await service.board(ctx, project.id, skip=0, limit=50)
    assert page.board is not None and page.board.can_edit and page.can_create
    assert [item.id for item in page.items] == [task.id]
    assert not page.has_more

    before = await service.workspace(ctx, task.id)
    assert before.working_conversation is None
    assert before.source_conversation is not None
    assert before.source_conversation.id == source.id
    first = await service.ensure_conversation(ctx, task.id)
    second = await service.ensure_conversation(ctx, task.id)
    assert first.id == second.id and first.id != source.id
    working = await db.get(Conversation, first.id)
    assert working is not None and working.project_id == project.id
    assert (await service.workspace(ctx, task.id)).working_conversation == first


@pytest.mark.security
async def test_hidden_source_and_cross_tenant_task_are_not_disclosed(db: AsyncSession) -> None:
    ctx, project, user = await _world(db)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Review"))
    hidden = Conversation(
        organization_id=ctx.organization_id, user_id=user.id, title="Private evidence"
    )
    db.add(hidden)
    await db.flush()
    link = await db.get(TaskLink, task.id)
    assert link is not None
    link.source_conversation_id = hidden.id
    await db.flush()

    member = User(email=f"{uuid4()}@example.com", hashed_password="x")
    db.add(member)
    await db.flush()
    db.add(
        OrganizationMember(organization_id=ctx.organization_id, user_id=member.id, role="member")
    )
    project.visibility = "org"
    await db.flush()
    member_ctx = AuthContext(
        user_id=member.id, organization_id=ctx.organization_id, role=OrgRoleName.MEMBER
    )
    member_workspace = await service.workspace(member_ctx, task.id)
    assert member_workspace.source_conversation is None
    assert member_workspace.task.id == task.id

    other_user = User(email=f"{uuid4()}@example.com", hashed_password="x")
    db.add(other_user)
    await db.flush()
    other_org = Organization(
        name="Other", slug=f"other-{uuid4().hex}", created_by_user_id=other_user.id
    )
    db.add(other_org)
    await db.flush()
    other = AuthContext(user_id=other_user.id, organization_id=other_org.id, role=OrgRoleName.OWNER)
    with pytest.raises(NotFoundError):
        await service.board(other, project.id, skip=0, limit=50)
    with pytest.raises(NotFoundError):
        await service.workspace(other, task.id)


async def test_workflow_rounds_are_idempotent_and_revision_bound(db: AsyncSession) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Run and review"))
    request = TaskWorkflowStart(
        workflow_id=workflow.id,
        input={},
        expected_revision=task.revision,
        client_request_id="round-one",
    )
    first = await service.start_workflow(ctx, task.id, request)
    repeated = await service.start_workflow(ctx, task.id, request)
    assert repeated.id == first.id and first.task_id == task.id
    assert await db.scalar(select(func.count()).select_from(TaskWorkflowRunLink)) == 1
    with pytest.raises(ConflictError):
        await service.start_workflow(
            ctx, task.id, request.model_copy(update={"input": {"different": True}})
        )
    changed = await TaskService(db).update(
        ctx,
        task.id,
        TaskUpdate(
            title="Run and review again",
            description=task.description,
            status=task.status,
            assignee_user_id=task.assignee_user_id,
            assignee_agent_id=task.assignee_agent_id,
            next_actor=task.next_actor,
            expected_revision=task.revision,
        ),
    )
    assert changed.revision > task.revision
    assert (await service.start_workflow(ctx, task.id, request)).id == first.id
    with pytest.raises(ConflictError):
        await service.start_workflow(
            ctx, task.id, request.model_copy(update={"client_request_id": "round-two"})
        )
    current = await service.workspace(ctx, task.id)
    assert [run.id for run in current.runs] == [first.id]
    assert current.task.status == "planned"


@pytest.mark.parametrize("entry_definition", ["debug.echo", "trigger.api"])
async def test_milestone_workflow_cannot_start_from_task_shortcut(
    db: AsyncSession, entry_definition: str
) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project, entry_definition=entry_definition)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Stage review"))
    binding = {f"{ctx.organization_id}/{project.id}/production": str(workflow.id)}
    with (
        patch.dict("os.environ", {"AGENTICOS_MILESTONE_WORKFLOWS": json.dumps(binding)}),
        pytest.raises(ConflictError, match="project milestone") as error,
    ):
        await service.start_workflow(
            ctx,
            task.id,
            TaskWorkflowStart(
                workflow_id=workflow.id,
                input={},
                expected_revision=task.revision,
                client_request_id="attempted-shortcut",
            ),
        )
    assert error.value.details == {"project_id": str(project.id), "node_key": "production"}
    assert await db.scalar(select(func.count()).select_from(TaskWorkflowRunLink)) == 0


async def test_archived_board_allows_history_but_refuses_new_chat_and_run(
    db: AsyncSession,
) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Frozen task"))
    await VirtualTableService(db).archive_table(ctx, task.table_id)
    before_conversations = await db.scalar(select(func.count()).select_from(Conversation))
    before_runs = await db.scalar(select(func.count()).select_from(WorkflowRun))
    before_jobs = await db.scalar(select(func.count()).select_from(BackgroundJob))

    workspace = await service.workspace(ctx, task.id)
    assert workspace.task.id == task.id
    assert not workspace.can_edit and not workspace.can_run
    board = await service.board(ctx, project.id, skip=0, limit=50)
    assert board.board is not None and not board.board.can_edit and not board.can_create
    with pytest.raises(ConflictError, match="archived"):
        await service.ensure_conversation(ctx, task.id)
    with pytest.raises(ConflictError, match="archived"):
        await service.start_workflow(
            ctx,
            task.id,
            TaskWorkflowStart(
                workflow_id=workflow.id,
                input={},
                expected_revision=task.revision,
                client_request_id="blocked-round",
            ),
        )
    assert await db.scalar(select(func.count()).select_from(Conversation)) == before_conversations
    assert await db.scalar(select(func.count()).select_from(WorkflowRun)) == before_runs
    assert await db.scalar(select(func.count()).select_from(BackgroundJob)) == before_jobs


async def test_task_workflow_rejects_a_nonmanual_primary_entry(db: AsyncSession) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project, entry_definition="trigger.api")
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Manual launch only"))
    with pytest.raises(ConflictError, match="primary entry starts manually"):
        await service.start_workflow(
            ctx,
            task.id,
            TaskWorkflowStart(
                workflow_id=workflow.id,
                input={},
                expected_revision=task.revision,
                client_request_id="api-entry",
            ),
        )
    assert await db.scalar(select(func.count()).select_from(WorkflowRun)) == 0


async def test_task_workflow_requires_a_current_project_link(db: AsyncSession) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Linked workflow only"))
    link = await db.scalar(
        select(ProjectResource).where(
            ProjectResource.project_id == project.id,
            ProjectResource.workflow_id == workflow.id,
        )
    )
    assert link is not None
    await db.delete(link)
    await db.flush()
    with pytest.raises(NotFoundError, match="not linked"):
        await service.start_workflow(
            ctx,
            task.id,
            TaskWorkflowStart(
                workflow_id=workflow.id,
                input={},
                expected_revision=task.revision,
                client_request_id="unlinked",
            ),
        )
    assert await db.scalar(select(func.count()).select_from(WorkflowRun)) == 0


async def test_missing_task_binding_after_create_is_an_explicit_failure(
    db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx, project, user = await _world(db)
    source = Conversation(organization_id=ctx.organization_id, user_id=user.id, title="Source")
    db.add(source)
    await db.flush()
    original = task_repo.link
    reads = 0

    async def missing_after_create(session: AsyncSession, record_id):
        nonlocal reads
        reads += 1
        return None if reads == 4 else await original(session, record_id)

    monkeypatch.setattr(task_repo, "link", missing_after_create)
    with pytest.raises(RuntimeError, match="lifecycle binding"):
        await TaskWorkspaceService(db).create(
            ctx,
            project.id,
            ProjectTaskCreate(title="Broken link", source_conversation_id=source.id),
        )


async def test_disappearing_task_rows_refuse_chat_and_run(
    db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx, project, _ = await _world(db)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Race"))
    request = TaskWorkflowStart(
        workflow_id=uuid4(),
        input={},
        expected_revision=task.revision,
        client_request_id="race",
    )
    original_record = task_repo.record

    async def missing_locked_record(session: AsyncSession, record_id, org_id, *, lock=False):
        if lock:
            return None
        return await original_record(session, record_id, org_id, lock=lock)

    with monkeypatch.context() as change:
        change.setattr(task_repo, "record", missing_locked_record)
        with pytest.raises(NotFoundError, match="Task not found"):
            await service.ensure_conversation(ctx, task.id)
        with pytest.raises(NotFoundError, match="Task not found"):
            await service.start_workflow(ctx, task.id, request)

    original_link = task_repo.link
    reads = 0

    async def missing_second_link(session: AsyncSession, record_id):
        nonlocal reads
        reads += 1
        return None if reads == 2 else await original_link(session, record_id)

    with monkeypatch.context() as change:
        change.setattr(task_repo, "link", missing_second_link)
        with pytest.raises(NotFoundError, match="Task not found"):
            await service.ensure_conversation(ctx, task.id)
    with monkeypatch.context() as change:

        async def missing_board(*_args, **_kwargs):
            return None

        change.setattr(task_repo, "for_scope", missing_board)
        with pytest.raises(NotFoundError, match="Task not found"):
            await service.workspace(ctx, task.id)


async def test_a_vanished_workflow_metadata_does_not_appear_in_task_history(
    db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="History"))
    await service.start_workflow(
        ctx,
        task.id,
        TaskWorkflowStart(
            workflow_id=workflow.id,
            input={},
            expected_revision=task.revision,
            client_request_id="history",
        ),
    )
    original_get = workflow_repo.get
    reads = 0

    async def gone_on_second_lookup(session: AsyncSession, workflow_id, *, organization_id):
        nonlocal reads
        reads += 1
        if reads == 2:
            return None
        return await original_get(session, workflow_id, organization_id=organization_id)

    monkeypatch.setattr(workflow_repo, "get", gone_on_second_lookup)
    assert (await service.workspace(ctx, task.id)).runs == []


async def test_concurrent_ensure_reuses_one_working_conversation(
    db: AsyncSession, engine: AsyncEngine
) -> None:
    ctx, project, _ = await _world(db)
    task = await TaskWorkspaceService(db).create(
        ctx, project.id, ProjectTaskCreate(title="Concurrent chat")
    )
    await db.commit()
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def ensure():
        async with sessions() as session:
            result = await TaskWorkspaceService(session).ensure_conversation(ctx, task.id)
            await session.commit()
            return result.id

    first, second = await asyncio.gather(ensure(), ensure())
    assert first == second
    assert await db.scalar(select(func.count()).select_from(Conversation)) == 1


async def test_http_project_task_routes_return_the_declared_workspace_shape(
    engine: AsyncEngine,
) -> None:
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as setup:
        ctx, project, user = await _world(setup)
        workflow = await _workflow(setup, ctx, project)
        await setup.commit()

    async def session():
        async with sessions() as opened:
            try:
                yield opened
                await opened.commit()
            except BaseException:
                await opened.rollback()
                raise

    app.dependency_overrides[deps.get_db_session] = session
    app.dependency_overrides[deps.get_current_user] = lambda: user
    base = settings.API_V1_STR
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://test",
            headers={"X-Organization-Id": str(ctx.organization_id)},
        ) as client:
            board = await client.get(f"{base}/projects/{project.id}/task-board")
            assert board.status_code == 200, board.text
            assert board.json() == {
                "board": None,
                "items": [],
                "has_more": False,
                "can_create": True,
            }
            created = await client.post(
                f"{base}/projects/{project.id}/task-board/tasks",
                json={"title": "From HTTP", "description": "Review"},
            )
            assert created.status_code == 201, created.text
            task_id = created.json()["id"]
            filtered = await client.get(
                f"{base}/projects/{project.id}/task-board",
                params={"q": "  FROM http  ", "status": "planned"},
            )
            assert filtered.status_code == 200, filtered.text
            assert [item["id"] for item in filtered.json()["items"]] == [task_id]
            empty_status = await client.get(
                f"{base}/projects/{project.id}/task-board", params={"status": "done"}
            )
            assert empty_status.status_code == 200 and empty_status.json()["items"] == []
            blank = await client.get(
                f"{base}/projects/{project.id}/task-board", params={"q": "   "}
            )
            assert blank.status_code == 200 and blank.json()["items"][0]["id"] == task_id
            for invalid in ({"q": "x" * 161}, {"status": "unknown"}, {"q": "\x00"}):
                refused = await client.get(
                    f"{base}/projects/{project.id}/task-board", params=invalid
                )
                assert refused.status_code == 422

            workspace = await client.get(f"{base}/tasks/{task_id}/workspace")
            assert workspace.status_code == 200, workspace.text
            assert workspace.json()["task"]["id"] == task_id
            assert workspace.json()["working_conversation"] is None
            started = await client.post(f"{base}/tasks/{task_id}/working-conversation", json={})
            assert started.status_code == 200, started.text
            repeated = await client.post(f"{base}/tasks/{task_id}/working-conversation", json={})
            assert repeated.json()["id"] == started.json()["id"]

            request = {
                "workflow_id": str(workflow.id),
                "input": {},
                "expected_revision": created.json()["revision"],
                "client_request_id": "http-workflow-round",
            }
            launched = await client.post(f"{base}/tasks/{task_id}/workflow-runs", json=request)
            assert launched.status_code == 201, launched.text
            admitted = launched.json()
            assert admitted["task_id"] == task_id
            assert admitted["workflow_id"] == str(workflow.id)
            assert admitted["workflow_version_id"] == str(workflow.current_version_id)
            assert admitted["status"] == "running"
            duplicate = await client.post(f"{base}/tasks/{task_id}/workflow-runs", json=request)
            assert duplicate.status_code == 201, duplicate.text
            assert duplicate.json()["id"] == admitted["id"]
            after = await client.get(f"{base}/tasks/{task_id}/workspace")
            assert after.status_code == 200, after.text
            assert after.json()["project_id"] == str(project.id)
            assert after.json()["task"]["id"] == task_id
            assert after.json()["task"]["status"] == "planned"
            assert after.json()["working_conversation"]["id"] == started.json()["id"]
            assert [run["id"] for run in after.json()["runs"]] == [admitted["id"]]

            async with sessions() as persisted:
                run = await persisted.get(WorkflowRun, UUID(admitted["id"]))
                assert run is not None and run.project_id == project.id
                link = await persisted.get(TaskLink, UUID(task_id))
                assert link is not None
                assert link.workspace_conversation_id == UUID(started.json()["id"])
                assert link.conversation_id is None
                linked = list(
                    await persisted.scalars(
                        select(TaskWorkflowRunLink).where(
                            TaskWorkflowRunLink.organization_id == ctx.organization_id,
                            TaskWorkflowRunLink.task_record_id == UUID(task_id),
                        )
                    )
                )
                assert len(linked) == 1 and linked[0].workflow_run_id == run.id
                assert linked[0].created_by == user.id
    finally:
        app.dependency_overrides.clear()


async def test_concurrent_duplicate_workflow_requests_admit_one_run(
    engine: AsyncEngine,
) -> None:
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as setup:
        ctx, project, _ = await _world(setup)
        workflow = await _workflow(setup, ctx, project)
        task = await TaskWorkspaceService(setup).create(
            ctx, project.id, ProjectTaskCreate(title="One admission")
        )
        await setup.commit()

    request = TaskWorkflowStart(
        workflow_id=workflow.id,
        input={},
        expected_revision=task.revision,
        client_request_id="same-request",
    )

    async def start():
        async with sessions() as session:
            result = await TaskWorkspaceService(session).start_workflow(ctx, task.id, request)
            await session.commit()
            return result.id

    first, second = await asyncio.gather(start(), start())
    assert first == second
    async with sessions() as reader:
        assert await reader.scalar(select(func.count()).select_from(WorkflowRun)) == 1
        assert await reader.scalar(select(func.count()).select_from(TaskWorkflowRunLink)) == 1


@pytest.mark.security
async def test_board_and_task_use_live_read_and_edit_permissions(db: AsyncSession) -> None:
    ctx, project, _ = await _world(db)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Shared status"))
    project.visibility = "org"
    viewer = User(email=f"{uuid4()}@example.com", hashed_password="x")
    db.add(viewer)
    await db.flush()
    db.add(
        OrganizationMember(organization_id=ctx.organization_id, user_id=viewer.id, role="viewer")
    )
    await db.flush()
    viewer_ctx = AuthContext(
        user_id=viewer.id, organization_id=ctx.organization_id, role=OrgRoleName.VIEWER
    )
    workspace = await service.workspace(viewer_ctx, task.id)
    assert workspace.task.id == task.id
    assert not workspace.can_edit and not workspace.can_run
    with pytest.raises(NotFoundError):
        await service.ensure_conversation(viewer_ctx, task.id)
    with pytest.raises(NotFoundError):
        await service.start_workflow(
            viewer_ctx,
            task.id,
            TaskWorkflowStart(
                workflow_id=uuid4(),
                input={},
                expected_revision=task.revision,
                client_request_id="viewer",
            ),
        )
    read_key = AuthContext(
        user_id=ctx.user_id,
        organization_id=ctx.organization_id,
        role=OrgRoleName.OWNER,
        key_scopes=frozenset({Perm.PROJECTS_VIEW}),
    )
    with pytest.raises(NotFoundError, match="Task board"):
        await service.board(read_key, project.id, skip=0, limit=50)


async def test_hidden_run_and_inaccessible_working_chat_do_not_leak(db: AsyncSession) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Private run"))
    run = await service.start_workflow(
        ctx,
        task.id,
        TaskWorkflowStart(
            workflow_id=workflow.id,
            input={},
            expected_revision=task.revision,
            client_request_id="owner-round",
        ),
    )
    chat = await service.ensure_conversation(ctx, task.id)
    project.visibility = "org"
    member = User(email=f"{uuid4()}@example.com", hashed_password="x")
    db.add(member)
    await db.flush()
    db.add(
        OrganizationMember(organization_id=ctx.organization_id, user_id=member.id, role="member")
    )
    await db.flush()
    member_ctx = AuthContext(
        user_id=member.id, organization_id=ctx.organization_id, role=OrgRoleName.MEMBER
    )
    assert (await service.workspace(member_ctx, task.id)).runs == []
    working = await db.get(Conversation, chat.id)
    assert working is not None
    working.project_id = None
    await db.flush()
    assert (await service.workspace(member_ctx, task.id)).working_conversation is None
    with pytest.raises(NotFoundError, match="Working conversation"):
        await service.ensure_conversation(member_ctx, task.id)
    assert (await service.workspace(ctx, task.id)).runs[0].id == run.id


async def test_source_idempotency_conflict_and_private_task_refusal(db: AsyncSession) -> None:
    ctx, project, user = await _world(db)
    service = TaskWorkspaceService(db)
    first = Conversation(organization_id=ctx.organization_id, user_id=user.id, title="First")
    second = Conversation(organization_id=ctx.organization_id, user_id=user.id, title="Second")
    db.add_all([first, second])
    await db.flush()
    await service.create(
        ctx,
        project.id,
        ProjectTaskCreate(
            title="Same external ID", external_id="shared", source_conversation_id=first.id
        ),
    )
    with pytest.raises(ConflictError, match="another source"):
        await service.create(
            ctx,
            project.id,
            ProjectTaskCreate(
                title="Same external ID", external_id="shared", source_conversation_id=second.id
            ),
        )
    private = await TaskService(db).create(ctx, TaskCreate(title="Private task"))
    with pytest.raises(NotFoundError, match="Task not found"):
        await service.workspace(ctx, private.id)


async def test_draft_missing_version_and_unrelated_stage_binding_refuse_or_run(
    db: AsyncSession,
) -> None:
    ctx, project, _ = await _world(db)
    workflow = await _workflow(db, ctx, project)
    service = TaskWorkspaceService(db)
    task = await service.create(ctx, project.id, ProjectTaskCreate(title="Version gate"))
    request = TaskWorkflowStart(
        workflow_id=workflow.id,
        input={},
        expected_revision=task.revision,
        client_request_id="version-round",
    )
    pinned = workflow.current_version_id
    workflow.current_version_id = None
    await db.flush()
    with pytest.raises(WorkflowNotRunnableError):
        await service.start_workflow(ctx, task.id, request)
    workflow.current_version_id = uuid4()
    await db.flush()
    with pytest.raises(WorkflowNotRunnableError):
        await service.start_workflow(ctx, task.id, request)
    workflow.current_version_id = pinned
    await db.flush()
    unrelated = {f"{ctx.organization_id}/{project.id}/production": str(uuid4())}
    with patch.dict("os.environ", {"AGENTICOS_MILESTONE_WORKFLOWS": json.dumps(unrelated)}):
        assert (await service.start_workflow(ctx, task.id, request)).task_id == task.id


@pytest.mark.security
async def test_project_task_search_and_status_filter_before_pagination(db: AsyncSession) -> None:
    """A matching task beyond page one is discoverable only inside its own project."""
    ctx, project, user = await _world(db)
    service = TaskWorkspaceService(db)
    tasks = []
    started = datetime(2026, 12, 11, tzinfo=UTC)
    for index in range(53):
        task = await service.create(
            ctx,
            project.id,
            ProjectTaskCreate(
                title="Beyond-title-page" if index == 51 else f"Task {index}",
                description="Hidden-description-needle" if index == 52 else "Ordinary work",
            ),
        )
        record = await task_repo.record(db, task.id, ctx.organization_id)
        assert record is not None
        record.created_at = started + timedelta(seconds=index)
        tasks.append(task)
    await db.flush()
    for task in tasks[-2:]:
        await service.tasks.update(
            ctx,
            task.id,
            TaskUpdate.model_validate(
                task.model_dump(include=set(TaskFields.model_fields))
                | {"status": "blocked", "expected_revision": task.revision}
            ),
        )
    other = Project(
        organization_id=ctx.organization_id,
        owner_user_id=user.id,
        name="Other project",
        backend="state",
    )
    db.add(other)
    await db.flush()
    unrelated = await service.create(
        ctx,
        other.id,
        ProjectTaskCreate(title="Beyond-title-page", description="Hidden-description-needle"),
    )

    default = await service.board(ctx, project.id, skip=0, limit=50)
    assert len(default.items) == 50 and default.has_more
    assert not {tasks[-2].id, tasks[-1].id} & {item.id for item in default.items}
    later = await service.board(ctx, project.id, skip=50, limit=50)
    assert {item.id for item in later.items} == {task.id for task in tasks[50:]}
    assert not later.has_more
    blank = await service.board(ctx, project.id, skip=0, limit=50, search="   ")
    assert [item.id for item in blank.items] == [item.id for item in default.items]
    assert blank.has_more == default.has_more

    for query, expected in [
        ("  BEYOND-title-page  ", tasks[-2].id),
        ("hidden-description-needle", tasks[-1].id),
    ]:
        result = await service.board(ctx, project.id, skip=0, limit=50, search=query)
        assert [item.id for item in result.items] == [expected] and not result.has_more
        assert unrelated.id not in {item.id for item in result.items}
    first_status = await service.board(ctx, project.id, skip=0, limit=1, status="blocked")
    second_status = await service.board(ctx, project.id, skip=1, limit=1, status="blocked")
    assert [item.id for item in first_status.items] == [tasks[-2].id] and first_status.has_more
    assert [item.id for item in second_status.items] == [
        tasks[-1].id
    ] and not second_status.has_more
    combined = await service.board(
        ctx, project.id, skip=0, limit=1, status="blocked", search="hidden-description-needle"
    )
    assert [item.id for item in combined.items] == [tasks[-1].id] and not combined.has_more
    no_match = await service.board(ctx, project.id, skip=0, limit=50, search="not-present")
    assert no_match.items == [] and not no_match.has_more
    other_result = await service.board(
        ctx, other.id, skip=0, limit=50, search="hidden-description-needle"
    )
    assert [item.id for item in other_result.items] == [unrelated.id]
