"""Project task summaries preserve native identity and actual action authority."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.core.exceptions import AuthorizationError, NotFoundError
from app.core.permissions import AuthContext
from app.db.models.workflow_run import WorkflowRun
from app.repositories import project_flow as flow_repo
from app.repositories import workflow_run as run_repo
from app.services import project_resources as module
from app.services.project import ProjectService
from app.services.project_resources import ProjectResourceService
from app.services.workflow_execution import WorkflowExecutionService
from app.services.workflow_execution.approvals import WorkflowApprovalService

pytestmark = pytest.mark.anyio


def _run(**values) -> WorkflowRun:
    run_id = uuid4()
    fields = {
        "id": run_id,
        "workflow_id": uuid4(),
        "workflow_version_id": None,
        "root_run_id": run_id,
        "causation_run_id": None,
        "retry_of_run_id": None,
        "depth": 0,
        "mode": "real",
        "status": "running",
        "triggered_by": "chat",
        "created_at": datetime.now(UTC),
        "started_at": None,
        "ended_at": None,
        "source_conversation_id": None,
        "source_message_id": None,
    }
    fields.update(values)
    return WorkflowRun(**fields)


@pytest.fixture
def setup(monkeypatch):
    service = ProjectResourceService(AsyncMock())
    ctx = AuthContext(user_id=uuid4(), organization_id=uuid4(), role="owner")
    monkeypatch.setattr(service.projects, "get", AsyncMock())
    monkeypatch.setattr(module, "accessible_ids", AsyncMock(return_value=set()))
    monkeypatch.setattr(module.workflow_run_repo, "project_workflows", AsyncMock(return_value=[]))
    monkeypatch.setattr(
        module.workflow_run_repo, "project_action_candidates", AsyncMock(return_value=[])
    )
    monkeypatch.setattr(
        module.workflow_run_repo, "list_project_runs", AsyncMock(return_value=([], [], 0))
    )
    return service, ctx, uuid4()


async def test_an_empty_task_page_retains_the_total_without_loading_content(setup):
    service, ctx, project_id = setup
    module.workflow_run_repo.list_project_runs.return_value = [], [], 4
    result = await service.project_workflow_runs(ctx, project_id, skip=4)
    assert result.items == [] and result.total == 4


@pytest.mark.security
async def test_task_read_requires_project_view_before_any_run_query(setup):
    service, ctx, project_id = setup
    service.projects.get.side_effect = NotFoundError(message="Project not found")
    with pytest.raises(NotFoundError):
        await service.project_workflow_runs(ctx, project_id)
    module.workflow_run_repo.list_project_runs.assert_not_awaited()


@pytest.mark.security
async def test_no_subject_cannot_be_mistaken_for_unrestricted_workflow_access(setup):
    service, ctx, project_id = setup
    ctx = AuthContext(user_id=None, organization_id=ctx.organization_id, role="owner")
    with pytest.raises(NotFoundError):
        await service.project_workflow_runs(ctx, project_id)
    module.workflow_run_repo.list_project_runs.assert_not_awaited()


@pytest.mark.security
async def test_source_links_require_actual_conversation_access_even_for_run_readers(
    setup, monkeypatch
):
    service, ctx, project_id = setup
    root = _run(source_conversation_id=uuid4(), source_message_id=uuid4(), retry_of_run_id=uuid4())
    child = _run(
        root_run_id=root.id,
        causation_run_id=root.id,
        retry_of_run_id=root.id,
        source_conversation_id=uuid4(),
        source_message_id=uuid4(),
    )
    module.workflow_run_repo.list_project_runs.return_value = [root], [root, child], 1
    monkeypatch.setattr(
        module.workflow_run_repo,
        "workflows_for_runs",
        AsyncMock(
            return_value={
                root.id: SimpleNamespace(name="Trial"),
                child.id: SimpleNamespace(name="Review"),
            }
        ),
    )

    async def conversation(self, conversation_id, **kwargs):
        if conversation_id == root.source_conversation_id:
            raise NotFoundError(message="Conversation not found")
        return SimpleNamespace()

    monkeypatch.setattr(module.ConversationService, "get_conversation", conversation)
    result = await service.project_workflow_runs(ctx, project_id)
    (task,) = result.items
    assert task.id == root.id and task.retry_of_run_id is None
    assert task.source_conversation_id is None and task.source_message_id is None
    assert not task.can_open_conversation
    (called,) = task.children
    assert called.id == child.id and called.retry_of_run_id == root.id
    assert (
        called.can_open_conversation
        and called.source_conversation_id == child.source_conversation_id
    )


@pytest.mark.parametrize("has_questions", [True, False])
async def test_input_action_uses_the_native_question_authority(setup, monkeypatch, has_questions):
    service, ctx, _ = setup
    run = _run(status="waiting_for_user")
    monkeypatch.setattr(
        module.WorkflowExecutionService,
        "questions",
        AsyncMock(return_value=[object()] if has_questions else []),
    )
    assert await service._task_pending_actions(ctx, [run]) == (
        {run.id: "input"} if has_questions else {}
    )


@pytest.mark.security
async def test_waiting_on_someone_elses_approval_is_not_my_pending_action(setup, monkeypatch):
    service, ctx, _ = setup
    monkeypatch.setattr(
        WorkflowApprovalService,
        "queue",
        AsyncMock(side_effect=AuthorizationError(message="Refused")),
    )
    assert await service._task_pending_actions(ctx, [_run(status="waiting_approval")]) == {}


@pytest.mark.security
@pytest.mark.parametrize("expiry", [None, "future"])
async def test_only_a_current_decidable_approval_becomes_an_action(setup, monkeypatch, expiry):
    service, ctx, _ = setup
    run = _run(status="waiting_approval")
    row = SimpleNamespace(
        workflow_run_id=run.id,
        can_decide=True,
        expires_at=None if expiry is None else datetime.now(UTC) + timedelta(days=1),
    )
    monkeypatch.setattr(
        WorkflowApprovalService,
        "queue",
        AsyncMock(return_value=SimpleNamespace(items=[row], total=1)),
    )
    assert await service._task_pending_actions(ctx, [run]) == {run.id: "approval"}


@pytest.mark.security
async def test_expired_approval_does_not_hide_a_later_decidable_one(setup, monkeypatch):
    service, ctx, _ = setup
    run = _run(status="waiting_approval")
    expired = SimpleNamespace(can_decide=True, expires_at=datetime.now(UTC) - timedelta(days=1))
    valid = SimpleNamespace(can_decide=True, expires_at=None, workflow_run_id=run.id)
    monkeypatch.setattr(
        WorkflowApprovalService,
        "queue",
        AsyncMock(
            side_effect=[
                SimpleNamespace(items=[expired], total=2),
                SimpleNamespace(items=[valid], total=2),
            ]
        ),
    )
    assert await service._task_pending_actions(ctx, [run]) == {run.id: "approval"}


@pytest.mark.parametrize("items", [[], [SimpleNamespace(can_decide=False, expires_at=None)]])
async def test_empty_or_non_decidable_queue_has_no_pending_action(setup, monkeypatch, items):
    service, ctx, _ = setup
    monkeypatch.setattr(
        WorkflowApprovalService,
        "queue",
        AsyncMock(return_value=SimpleNamespace(items=items, total=len(items))),
    )
    assert await service._task_pending_actions(ctx, [_run(status="waiting_approval")]) == {}


@pytest.mark.security
@pytest.mark.parametrize("state", ["valid", "archived", "moved", "key", "no-person"])
async def test_chat_retry_rechecks_the_frozen_source_project(setup, monkeypatch, state):
    _, ctx, project_id = setup
    service = WorkflowExecutionService(AsyncMock())
    origin = _run(source_conversation_id=uuid4())
    if state == "key":
        ctx = AuthContext(
            user_id=ctx.user_id,
            organization_id=ctx.organization_id,
            role="owner",
            api_key_id=uuid4(),
        )
    elif state == "no-person":
        ctx = AuthContext(user_id=None, organization_id=ctx.organization_id, role="owner")
    monkeypatch.setattr(ProjectService, "get", AsyncMock())
    monkeypatch.setattr(flow_repo, "native_run_milestone", AsyncMock(return_value=None))
    monkeypatch.setattr(run_repo, "get_run", AsyncMock(return_value=origin))
    monkeypatch.setattr(
        module.ConversationService,
        "get_conversation",
        AsyncMock(
            return_value=SimpleNamespace(
                project_id=uuid4() if state == "moved" else project_id,
                is_archived=state == "archived",
            )
        ),
    )
    if state == "valid":
        await service._require_project_launch(
            ctx, origin.workflow_id, project_id, origin_run_id=origin.id
        )
    else:
        with pytest.raises(NotFoundError):
            await service._require_project_launch(
                ctx, origin.workflow_id, project_id, origin_run_id=origin.id
            )
