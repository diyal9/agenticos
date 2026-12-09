"""A workflow output may be scored without creating an extra model transcript."""

from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from sqlalchemy.dialects import postgresql

from app.core.exceptions import BadRequestError, NotFoundError
from app.core.permissions import AuthContext
from app.repositories import workflow_run as workflow_run_repo
from app.services.agent_runner import AgentRunnerService
from app.services.scoring import ScoringService
from app.services.workflow_execution.facade import WorkflowExecutionService

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize(
    "surface,stored,visible,node_exists,expected",
    [
        ("workflow", "actual model answer", True, True, "actual model answer"),
        ("workflow", {"not": "text"}, True, True, None),
        ("workflow", None, True, False, None),
        ("workflow", "restricted output", False, True, None),
        ("web", "unrelated output", True, True, None),
    ],
)
async def test_only_authorized_workflow_saved_text_can_be_scored(
    monkeypatch, surface, stored, visible, node_exists, expected
):
    org, run_id, workflow_run_id = uuid4(), uuid4(), uuid4()
    ctx = AuthContext(user_id=uuid4(), organization_id=org, role="owner")
    run = SimpleNamespace(
        id=run_id,
        surface=surface,
        status="completed",
        started_at=datetime.now(UTC),
        ended_at=datetime.now(UTC),
        cost_usd=Decimal("0.01"),
        agent_id=uuid4(),
    )
    monkeypatch.setattr(
        AgentRunnerService, "get_run_transcript", AsyncMock(return_value=(run, [], 0))
    )
    node = SimpleNamespace(id=uuid4(), workflow_run_id=workflow_run_id)
    lookup = AsyncMock(return_value=node if node_exists else None)
    monkeypatch.setattr(workflow_run_repo, "model_answer_node", lookup)
    access = AsyncMock(
        return_value=SimpleNamespace(
            items=[SimpleNamespace(output={"text": stored, "agent_run_id": str(run_id)})]
        )
    )
    if not visible:
        access.side_effect = NotFoundError(message="Workflow not found", details={})
    monkeypatch.setattr(WorkflowExecutionService, "node_runs", access)
    service = ScoringService(AsyncMock())
    monkeypatch.setattr(service, "_calls_of", AsyncMock(return_value=((), False)))
    if expected is not None:
        answer = await service.answer_of(ctx, run_id)
        assert answer.text == expected
        assert answer.run_id == run_id
        assert lookup.await_args.kwargs["organization_id"] == org
        access.assert_awaited_once_with(ctx, workflow_run_id, node_run_id=node.id)
    else:
        with pytest.raises(NotFoundError if not visible else BadRequestError):
            await service.answer_of(ctx, run_id)
    if surface != "workflow":
        lookup.assert_not_awaited()
    if not node_exists:
        access.assert_not_awaited()


async def test_model_answer_query_reads_actual_attempt_result_and_scopes_both_tables():
    org, run_id = uuid4(), uuid4()
    result = MagicMock()
    result.scalar_one_or_none.return_value = None
    db = AsyncMock()
    db.execute.return_value = result
    assert await workflow_run_repo.model_answer_node(db, run_id, organization_id=org) is None
    query = db.execute.await_args.args[0]
    sql = str(query.compile(dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}))
    assert "node_attempts.result" in sql
    assert "agent_run_id" in sql
    assert sql.count(f"organization_id = '{org}'") == 2


@pytest.mark.parametrize("nested", [False, True])
async def test_judge_keeps_only_an_already_exported_parent_context(monkeypatch, nested):
    from app.schemas.scoring import DatasetScoring, JudgeScorer, RubricCriterion
    from app.services import langfuse_credentials, scoring
    from app.services.scorers import CaseView, ScoredAnswer, judge_criteria

    ctx = AuthContext(user_id=uuid4(), organization_id=uuid4(), role="owner")
    case = CaseView(
        input="feedback",
        history=[],
        reference_answer=None,
        counter_example=None,
        expected_tool_calls=[],
        order_mode="any",
        checks=[],
    )
    answer = ScoredAnswer(text="review", run_id=uuid4())
    config = DatasetScoring(
        judge=JudgeScorer(
            enabled=True,
            criteria=[RubricCriterion(name="complete", description="All feedback remains")],
        )
    )
    tracer = MagicMock()
    monkeypatch.setattr(scoring.trace, "get_tracer", lambda _name: tracer)
    monkeypatch.setattr(scoring, "active_export", lambda: nested)
    monkeypatch.setattr(langfuse_credentials, "refresh_credentials", AsyncMock(return_value=True))
    service = ScoringService(AsyncMock())
    monkeypatch.setattr(service, "_answering_bases", AsyncMock(return_value=[]))
    monkeypatch.setattr(
        service.judge,
        "run",
        AsyncMock(side_effect=NotFoundError(message="Judge missing", details={})),
    )
    await service._judge(ctx, case, answer, judge_criteria(case, config, []), config)
    recorded = tracer.start_as_current_span.call_args.kwargs
    if nested:
        assert recorded["context"] is None
    else:
        assert len(recorded["context"]) == 0
    assert recorded["attributes"]["evaluation.answer_run_id"] == str(answer.run_id)
