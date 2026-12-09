"""Managed prompts stay pinned and score export preserves the platform's verdicts."""

from collections.abc import Callable
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from app.core.config import settings
from app.core.exceptions import BadRequestError, NotFoundError
from app.core.permissions import AuthContext
from app.schemas.langfuse_quality import LangfusePromptPin, LangfusePromptSnapshot
from app.services import langfuse_quality as quality
from app.workflows.contracts.results import Completed
from app.workflows.nodes import _model_step
from app.workflows.nodes.ai_prompt import _handler as ai_prompt
from app.workflows.nodes.ai_prompt._handler import AiPromptConfig, _spec

pytestmark = pytest.mark.anyio


def _transport(
    monkeypatch: pytest.MonkeyPatch, handler: Callable[[httpx.Request], httpx.Response]
) -> None:
    original = httpx.AsyncClient
    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(
        quality.httpx, "AsyncClient", lambda **kw: original(transport=transport, **kw)
    )
    monkeypatch.setattr(quality, "credentials", lambda: ("public", "private"))
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", "https://langfuse.invalid")


async def test_exact_prompt_version_substitutes_once_and_stays_frozen(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def respond(request: httpx.Request) -> httpx.Response:
        assert request.url.params["version"] == "2"
        return httpx.Response(
            200,
            json={
                "id": "p2",
                "name": "priority",
                "version": 2,
                "type": "text",
                "prompt": "Rank {{rule}}",
            },
        )

    _transport(monkeypatch, respond)
    snapshot = await quality.fetch_prompt(
        LangfusePromptPin(name="priority", version=2, variables={"rule": "{{other}}"})
    )
    assert snapshot.text == "Rank {{other}}"
    config = AiPromptConfig(
        model_profile_id=uuid4(), instructions=snapshot.text, langfuse_prompt=snapshot
    )
    assert _spec(config).instructions == snapshot.text
    model_call = AsyncMock(return_value=_model_step.Answer("ranked", None, uuid4()))
    monkeypatch.setattr(_model_step, "ask", model_call)
    with patch.object(ai_prompt, "prompt_scope", wraps=ai_prompt.prompt_scope) as scope:
        result = await ai_prompt.handle(
            config, ai_prompt.AiPromptInput(prompt="Rank this feedback")
        )
    assert isinstance(result, Completed)
    assert result.output.text == "ranked"
    scope.assert_called_once_with(snapshot.name, snapshot.version, snapshot.sha256)
    model_call.assert_awaited_once_with(config, _spec(config), "Rank this feedback")
    assert LangfusePromptSnapshot.model_validate(snapshot.model_dump()).version == 2
    with pytest.raises(ValidationError, match="Detach"):
        AiPromptConfig(model_profile_id=uuid4(), instructions="changed", langfuse_prompt=snapshot)
    with pytest.raises(ValidationError, match="digest"):
        LangfusePromptSnapshot.model_validate({**snapshot.model_dump(), "text": "changed"})


async def test_missing_variable_or_wrong_remote_version_refuses_pin(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    version = 2

    def respond(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "id": "p",
                "name": "priority",
                "version": version,
                "type": "text",
                "prompt": "{{rule}}",
            },
        )

    _transport(monkeypatch, respond)
    with pytest.raises(BadRequestError, match="variables"):
        await quality.fetch_prompt(LangfusePromptPin(name="priority", version=2))
    version = 1
    with pytest.raises(BadRequestError, match="exact"):
        await quality.fetch_prompt(LangfusePromptPin(name="priority", version=2))


def test_unbound_organization_cannot_read_prompts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", uuid4())
    with pytest.raises(NotFoundError):
        quality.require_langfuse_organization(uuid4())


async def test_outage_does_not_expose_transport_or_credential(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def respond(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("private in request", request=request)

    _transport(monkeypatch, respond)
    with pytest.raises(quality.LangfuseUnavailableError) as caught:
        await quality.fetch_prompt(LangfusePromptPin(name="priority", version=1))
    assert "private" not in caught.value.message


async def test_score_retries_keep_ids_and_withdraw_human_verdict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json

    org, dataset, score_id, run_id = uuid4(), uuid4(), uuid4(), uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    score = SimpleNamespace(
        id=score_id,
        run_id=run_id,
        case_id=uuid4(),
        created_at=datetime.now(UTC),
        judge={"rubric_hash": "fixed"},
        results=[
            {
                "scorer": "judge",
                "name": "priority",
                "required": True,
                "status": "fail",
                "score": 0.0,
                "reason": "private answer",
            }
        ],
        human_passed=False,
    )
    monkeypatch.setattr(quality.case_score_repo, "get", AsyncMock(return_value=score))
    monkeypatch.setattr(
        quality.agent_run_repo,
        "get_run",
        AsyncMock(
            return_value=SimpleNamespace(logfire_trace_id="a" * 32, trace_provider="langfuse")
        ),
    )
    batches, deleted = [], []
    reject = False

    def respond(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            batches.append(json.loads(request.content))
            assert b"private answer" not in request.content
            if reject:
                return httpx.Response(207, json={"accepted": 0, "rejected": 1, "errors": []})
            return httpx.Response(202, json={"message": "accepted"})
        deleted.append(request.url.path)
        return httpx.Response(404)

    _transport(monkeypatch, respond)
    await quality.sync_score(AsyncMock(), org, dataset, score_id)
    await quality.sync_score(AsyncMock(), org, dataset, score_id)
    assert batches[0] == batches[1]
    human_id = batches[0][1]["id"]
    score.human_passed = None
    await quality.sync_score(AsyncMock(), org, dataset, score_id)
    assert len(batches[2]) == 1
    assert deleted == [f"/api/public/scores/{human_id}"]
    reject = True
    result = await quality.sync_score(AsyncMock(), org, dataset, score_id)
    assert result.accepted == 0
    assert result.rejected == 1
    assert len(batches) == 4


def test_legacy_prompt_config_remains_usable() -> None:
    config = AiPromptConfig(model_profile_id=uuid4(), instructions="existing instructions")
    assert _spec(config).instructions == "existing instructions"


async def test_resolving_prompt_preserves_unsaved_graph_and_refuses_foreign_workflow(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    org, workflow_id, node_id = uuid4(), uuid4(), uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    graph = {
        "nodes": [
            {
                "id": str(node_id),
                "definition_id": "ai.prompt",
                "config": {"instructions": "unchanged"},
            }
        ]
    }
    get = AsyncMock(return_value=SimpleNamespace(draft_graph=graph))
    monkeypatch.setattr(quality.workflow_repo, "get", get)
    access = AsyncMock(return_value=True)
    monkeypatch.setattr(quality, "resolve_access", access)
    fetch = AsyncMock(return_value="resolved")
    monkeypatch.setattr(quality, "fetch_prompt", fetch)
    ctx = AuthContext(user_id=uuid4(), organization_id=org, role="owner")
    request = LangfusePromptPin(name="priority", version=2)
    service = quality.LangfuseQualityService(AsyncMock())
    assert await service.resolve_prompt(ctx, workflow_id, node_id, request) == "resolved"
    assert graph["nodes"][0]["config"]["instructions"] == "unchanged"
    assert get.await_args.kwargs["organization_id"] == org
    access.return_value = False
    with pytest.raises(NotFoundError):
        await service.resolve_prompt(ctx, workflow_id, node_id, request)
    assert fetch.await_count == 1


async def test_export_job_is_queued_in_score_transaction_only_for_bound_org(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.services import background_jobs

    org, dataset_id, score_id = uuid4(), uuid4(), uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    monkeypatch.setattr(quality, "credentials", lambda: ("public", "private"))
    enqueue = AsyncMock()
    monkeypatch.setattr(background_jobs, "enqueue", enqueue)
    db = AsyncMock()
    await quality.enqueue_score(db, uuid4(), dataset_id, score_id)
    enqueue.assert_not_awaited()
    await quality.enqueue_score(db, org, dataset_id, score_id)
    assert enqueue.await_args.args[0] is db
    assert enqueue.await_args.kwargs["concurrency_key"] == f"langfuse-score:{score_id}"
