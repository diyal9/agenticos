"""Failure and authorization paths of managed Prompt and score operations."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest

from app.api.deps import get_langfuse_quality_service
from app.api.routes.v1 import langfuse_quality as routes
from app.core.config import settings
from app.core.exceptions import BadRequestError, NotFoundError
from app.core.permissions import AuthContext
from app.schemas.langfuse_quality import LangfusePromptPin
from app.services import langfuse_quality as quality
from tests.test_langfuse_quality import _transport

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize("status", [404, 500, 200])
async def test_fetch_missing_failed_and_invalid_responses(
    monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    _transport(monkeypatch, lambda _request: httpx.Response(status, text="malformed"))
    expected = NotFoundError if status == 404 else quality.LangfuseUnavailableError
    with pytest.raises(expected):
        await quality.fetch_prompt(LangfusePromptPin(name="priority", version=1))


@pytest.mark.parametrize("replacement", ["", "x" * 20_001])
async def test_compiled_prompt_size_refused(
    monkeypatch: pytest.MonkeyPatch, replacement: str
) -> None:
    _transport(
        monkeypatch,
        lambda _request: httpx.Response(
            200,
            json={
                "id": "p",
                "name": "priority",
                "version": 1,
                "type": "text",
                "prompt": "{{rule}}",
            },
        ),
    )
    with pytest.raises(BadRequestError, match="Compiled"):
        await quality.fetch_prompt(
            LangfusePromptPin(name="priority", version=1, variables={"rule": replacement})
        )


async def test_fetch_and_sync_require_configuration(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(quality, "credentials", lambda: None)
    with pytest.raises(quality.LangfuseUnavailableError):
        await quality.fetch_prompt(LangfusePromptPin(name="priority", version=1))
    org = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    with pytest.raises(quality.LangfuseUnavailableError):
        await quality.sync_score(AsyncMock(), org, uuid4(), uuid4())
    from app.services import background_jobs

    enqueue = AsyncMock()
    monkeypatch.setattr(background_jobs, "enqueue", enqueue)
    await quality.enqueue_score(AsyncMock(), org, uuid4(), uuid4())
    enqueue.assert_not_awaited()


@pytest.mark.parametrize(
    "draft", [None, {"nodes": []}, {"nodes": [{"id": "other", "definition_id": "ai.prompt"}]}]
)
async def test_invalid_draft_node_refused(
    monkeypatch: pytest.MonkeyPatch, draft: dict[str, list[dict[str, str]]] | None
) -> None:
    org = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    monkeypatch.setattr(
        quality.workflow_repo, "get", AsyncMock(return_value=SimpleNamespace(draft_graph=draft))
    )
    monkeypatch.setattr(quality, "resolve_access", AsyncMock(return_value=True))
    with pytest.raises(BadRequestError):
        await quality.LangfuseQualityService(AsyncMock()).resolve_prompt(
            AuthContext(user_id=uuid4(), organization_id=org, role="owner"),
            uuid4(),
            uuid4(),
            LangfusePromptPin(name="priority", version=1),
        )


async def test_deleted_workflow_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    org = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    monkeypatch.setattr(quality.workflow_repo, "get", AsyncMock(return_value=None))
    with pytest.raises(NotFoundError):
        await quality.LangfuseQualityService(AsyncMock()).resolve_prompt(
            AuthContext(user_id=uuid4(), organization_id=org, role="owner"),
            uuid4(),
            uuid4(),
            LangfusePromptPin(name="priority", version=1),
        )


@pytest.mark.parametrize("missing", ["score", "run_id", "run", "trace", "provider"])
async def test_unexported_or_deleted_runs_create_no_orphan_scores(
    monkeypatch: pytest.MonkeyPatch, missing: str
) -> None:
    org = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    monkeypatch.setattr(quality, "credentials", lambda: ("public", "secret"))
    monkeypatch.setattr(quality, "langfuse_base_url", lambda: "https://tracing.example.test")
    score = (
        None
        if missing == "score"
        else SimpleNamespace(run_id=None if missing == "run_id" else uuid4())
    )
    run = (
        None
        if missing == "run"
        else SimpleNamespace(
            logfire_trace_id=None if missing == "trace" else "a" * 32,
            trace_provider=None if missing == "provider" else "langfuse",
        )
    )
    monkeypatch.setattr(quality.case_score_repo, "get", AsyncMock(return_value=score))
    monkeypatch.setattr(quality.agent_run_repo, "get_run", AsyncMock(return_value=run))
    result = await quality.sync_score(AsyncMock(), org, uuid4(), uuid4())
    assert result.accepted == 0


@pytest.mark.parametrize("status", [200, 500])
async def test_empty_scores_withdraw_human_verdict_and_transport_failure(
    monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    org = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    score = SimpleNamespace(
        id=uuid4(),
        run_id=uuid4(),
        case_id=uuid4(),
        created_at=datetime.now(UTC),
        judge={},
        human_passed=None,
        results=[
            {
                "scorer": "judge",
                "name": "error",
                "required": True,
                "status": "error",
                "score": None,
                "reason": "unavailable",
            }
        ],
    )
    monkeypatch.setattr(quality.case_score_repo, "get", AsyncMock(return_value=score))
    monkeypatch.setattr(
        quality.agent_run_repo,
        "get_run",
        AsyncMock(
            return_value=SimpleNamespace(logfire_trace_id="a" * 32, trace_provider="langfuse")
        ),
    )
    _transport(monkeypatch, lambda _request: httpx.Response(status))
    if status == 500:
        with pytest.raises(quality.LangfuseUnavailableError):
            await quality.sync_score(AsyncMock(), org, uuid4(), uuid4())
    else:
        assert (await quality.sync_score(AsyncMock(), org, uuid4(), uuid4())).accepted == 0


async def test_route_delegates_to_authorized_service() -> None:
    db = AsyncMock()
    assert get_langfuse_quality_service(db).db is db
    service = AsyncMock()
    service.resolve_prompt.return_value = "snapshot"
    ctx = AuthContext(user_id=uuid4(), organization_id=uuid4(), role="owner")
    data = LangfusePromptPin(name="priority", version=1)
    workflow_id, node_id = uuid4(), uuid4()
    assert await routes.resolve_prompt(workflow_id, node_id, data, ctx, service) == "snapshot"
    service.resolve_prompt.assert_awaited_once_with(ctx, workflow_id, node_id, data)
