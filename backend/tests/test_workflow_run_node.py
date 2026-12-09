"""`workflow.run`'s guards, without a database."""

import uuid
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError

from app.core.permissions import AuthContext
from app.services.workflow_execution import context
from app.workflows.contracts.results import Failed
from app.workflows.nodes.workflow_run import _handler

pytestmark = pytest.mark.anyio


class _Other(BaseModel):
    pass


async def test_a_step_with_no_workflow_to_run_fails_rather_than_guessing():
    result = await _handler.handle(None, None)
    assert isinstance(result, Failed) and result.error.code == "WORKFLOW_RUN_NOT_CONFIGURED"


async def test_a_resource_check_handed_another_nodes_config_has_nothing_to_say():
    ctx = AuthContext(user_id=uuid.uuid4(), organization_id=uuid.uuid4(), role="owner")
    assert await _handler.check_resources(MagicMock(), ctx, _Other()) == []


@pytest.mark.security
async def test_pinned_version_is_checked_at_publish_and_before_a_new_child_is_admitted():
    org = uuid.uuid4()
    ctx = AuthContext(user_id=uuid.uuid4(), organization_id=org, role="owner")
    workflow_id = uuid.uuid4()
    expected = uuid.uuid4()
    changed = uuid.uuid4()
    workflow = SimpleNamespace(
        id=workflow_id,
        status="published",
        live_triggers=["trigger.workflow_call"],
        current_version_id=changed,
    )
    config = _handler.WorkflowRunConfig(workflow_id=workflow_id, expected_version_id=expected)
    dispatch = context.DispatchContext(
        organization_id=org,
        workflow_run_id=uuid.uuid4(),
        node_run_id=uuid.uuid4(),
        node_instance_id=uuid.uuid4(),
        attempt_no=1,
        auth=ctx,
        resumed_agent_run_id=None,
    )
    caller = _caller()
    caller.budget_limit = None
    with (
        context.dispatching_as(dispatch),
        patch.object(_handler.workflow_repo, "get", new=AsyncMock(return_value=workflow)),
        patch.object(_handler.workflow_run_repo, "get_run", new=AsyncMock(return_value=caller)),
        patch.object(_handler, "resolve_access", new=AsyncMock(return_value=True)),
        patch.object(_handler, "_previous_call", new=AsyncMock(return_value=None)),
        patch.object(_handler.workflow_repo, "get_version", new=AsyncMock()) as version,
        patch.object(_handler, "_admit", new=AsyncMock()) as admit,
    ):
        assert await _handler.check_resources(MagicMock(), ctx, config) == [
            ("expected_version_id", "The workflow's published version has changed")
        ]
        refused = await _handler._call(MagicMock(), config, {})
        assert isinstance(refused, Failed)
        assert refused.error.code == "CALLED_WORKFLOW_VERSION_CHANGED"
        assert refused.error.bypassable is False
        version.assert_not_awaited()
        admit.assert_not_awaited()


@pytest.mark.parametrize("pinned", [False, True])
async def test_call_uses_live_version_when_unpinned_or_matching(pinned: bool):
    org = uuid.uuid4()
    ctx = AuthContext(user_id=uuid.uuid4(), organization_id=org, role="owner")
    workflow_id = uuid.uuid4()
    version_id = uuid.uuid4()
    workflow = SimpleNamespace(
        id=workflow_id,
        status="published",
        live_triggers=["trigger.workflow_call"],
        current_version_id=version_id,
    )
    config = _handler.WorkflowRunConfig(
        workflow_id=workflow_id, expected_version_id=version_id if pinned else None
    )
    dispatch = context.DispatchContext(
        organization_id=org,
        workflow_run_id=uuid.uuid4(),
        node_run_id=uuid.uuid4(),
        node_instance_id=uuid.uuid4(),
        attempt_no=1,
        auth=ctx,
        resumed_agent_run_id=None,
    )
    caller = _caller()
    caller.budget_limit = None
    admitted = object()
    with (
        context.dispatching_as(dispatch),
        patch.object(_handler.workflow_repo, "get", new=AsyncMock(return_value=workflow)),
        patch.object(_handler.workflow_run_repo, "get_run", new=AsyncMock(return_value=caller)),
        patch.object(_handler, "resolve_access", new=AsyncMock(return_value=True)),
        patch.object(_handler, "_previous_call", new=AsyncMock(return_value=None)),
        patch.object(
            _handler.workflow_repo, "get_version", new=AsyncMock(return_value=object())
        ) as get_version,
        patch.object(_handler, "_admit", new=AsyncMock(return_value=admitted)) as admit,
    ):
        assert await _handler._call(MagicMock(), config, {}) is admitted
        get_version.assert_awaited_once()
        assert get_version.await_args.args[1] == version_id
        admit.assert_awaited_once()


@pytest.mark.security
async def test_failed_child_retry_does_not_bypass_the_pinned_live_version():
    org = uuid.uuid4()
    ctx = AuthContext(user_id=uuid.uuid4(), organization_id=org, role="owner")
    workflow_id = uuid.uuid4()
    expected = uuid.uuid4()
    workflow = SimpleNamespace(
        id=workflow_id,
        status="published",
        live_triggers=["trigger.workflow_call"],
        current_version_id=uuid.uuid4(),
    )
    config = _handler.WorkflowRunConfig(workflow_id=workflow_id, expected_version_id=expected)
    dispatch = context.DispatchContext(
        organization_id=org,
        workflow_run_id=uuid.uuid4(),
        node_run_id=uuid.uuid4(),
        node_instance_id=uuid.uuid4(),
        attempt_no=1,
        auth=ctx,
        resumed_agent_run_id=None,
    )
    caller = _caller()
    caller.budget_limit = None
    previous = SimpleNamespace(
        id=uuid.uuid4(),
        status="failed",
        workflow_version_id=expected,
        input={"old": "frozen"},
    )
    with (
        context.dispatching_as(dispatch),
        patch.object(_handler.workflow_repo, "get", new=AsyncMock(return_value=workflow)),
        patch.object(_handler.workflow_run_repo, "get_run", new=AsyncMock(return_value=caller)),
        patch.object(_handler, "resolve_access", new=AsyncMock(return_value=True)),
        patch.object(_handler, "_previous_call", new=AsyncMock(return_value=previous)),
        patch.object(_handler.workflow_repo, "get_version", new=AsyncMock()) as get_version,
        patch.object(_handler, "_admit", new=AsyncMock()) as admit,
    ):
        result = await _handler._call(MagicMock(), config, {"new": "input"})
        assert isinstance(result, Failed)
        assert result.error.code == "CALLED_WORKFLOW_VERSION_CHANGED"
        get_version.assert_not_awaited()
        admit.assert_not_awaited()


def _caller() -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid.uuid4(),
        root_run_id=uuid.uuid4(),
        workflow_id=uuid.uuid4(),
        visited_trigger_ids=[],
        depth=0,
        public_origin=False,
        triggered_by="manual",
        impersonated=False,
    )


async def _admit_with_refusal(
    existing: object | None, *, refusal: Exception | None = None
) -> object:
    @asynccontextmanager
    async def savepoint():
        yield

    org = uuid.uuid4()
    dispatch = context.DispatchContext(
        organization_id=org,
        workflow_run_id=uuid.uuid4(),
        node_run_id=uuid.uuid4(),
        node_instance_id=uuid.uuid4(),
        attempt_no=1,
        auth=AuthContext(user_id=uuid.uuid4(), organization_id=org, role="owner"),
        resumed_agent_run_id=None,
        workflow_id=uuid.uuid4(),
    )
    db = MagicMock()
    db.begin_nested = savepoint
    lost = refusal or IntegrityError("insert", {}, Exception("duplicate parent_node_run_id"))
    with (
        context.dispatching_as(dispatch),
        patch(
            "app.services.workflow_execution.facade.WorkflowExecutionService.admit_call",
            new=AsyncMock(side_effect=lost),
        ),
        patch.object(
            _handler.workflow_run_repo, "get_run_called_by", AsyncMock(return_value=existing)
        ),
    ):
        return await _handler._admit(db, _caller(), MagicMock(), MagicMock(), {}, "workflow:x")


async def test_a_step_that_lost_the_race_to_call_adopts_the_run_that_won():
    winner = object()

    assert await _admit_with_refusal(winner) is winner


async def test_an_integrity_error_with_no_call_behind_it_is_raised():
    with pytest.raises(IntegrityError):
        await _admit_with_refusal(None)


@pytest.mark.security
async def test_retained_storage_exhaustion_is_not_retried_or_bypassed():
    from app.services.workflow_execution.exceptions import WorkflowInlineStorageLimitError

    result = await _admit_with_refusal(
        None, refusal=WorkflowInlineStorageLimitError(scope="organization")
    )
    assert isinstance(result, Failed)
    assert result.error.code == "WORKFLOW_INLINE_STORAGE_LIMIT"
    assert result.error.retryable is False and result.error.bypassable is False


@pytest.mark.parametrize("busy", [False, True])
async def test_input_validator_capacity_and_availability_remain_retryable(busy: bool) -> None:
    from app.core.exceptions import RateLimitError
    from app.services.workflow_execution.exceptions import WorkflowInputValidationUnavailableError

    refusal = (
        RateLimitError(message="Input validation is busy")
        if busy
        else WorkflowInputValidationUnavailableError(reason="failed")
    )
    result = await _admit_with_refusal(None, refusal=refusal)
    assert isinstance(result, Failed)
    assert result.error.code == refusal.code and result.error.retryable is True
