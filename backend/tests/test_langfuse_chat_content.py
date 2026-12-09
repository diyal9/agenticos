"""A web chat turn owns a session-linked trace through streaming and cleanup."""

import asyncio
import json
from collections.abc import AsyncGenerator, Iterator, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

import pytest
from opentelemetry import trace
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor, SpanExporter, SpanExportResult

from app.agents.capabilities.budget import SpendLedger
from app.agents.capabilities.compaction import ContextGauge
from app.agents.deps import AgentDeps
from app.agents.spec import AgentSpec, CapabilityBindingSpec
from app.core import langfuse_setup
from app.core.config import settings
from app.core.exceptions import AuthorizationError
from app.core.langfuse_setup import (
    _FilteredExporter,
    _ScopedBatchProcessor,
    active_export,
    export_scope,
    set_observation_io,
)
from app.db.models.agent_run import RunStatus
from app.services.agent_chat import ChatAgentRunner, ChatStream, ChatTurn
from app.services.agent_runner import PreparedRun
from app.services.message_history import REFUSED_TURN

pytestmark = pytest.mark.anyio


class MemoryExporter(SpanExporter):
    def __init__(self) -> None:
        self.spans: list[ReadableSpan] = []

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        self.spans.extend(spans)
        return SpanExportResult.SUCCESS

    def shutdown(self) -> None:
        pass


@dataclass
class ChatHarness:
    chat: ChatAgentRunner
    prepared: PreparedRun
    organization_id: UUID
    conversation_id: UUID
    user: MagicMock
    sink: MemoryExporter
    tracer: trace.Tracer
    finished_trace_ids: list[int]
    refresh: AsyncMock

    async def run(self, stream: ChatStream, *, message: str = "整理试玩反馈") -> ChatTurn:
        return await self.chat.run(
            user=self.user,
            organization_id=self.organization_id,
            agent_id=self.prepared.agent.id,
            user_input=message,
            message_history=[],
            conversation_id=self.conversation_id,
            ask_user=AsyncMock(return_value=[]),
            stream=stream,
        )


@pytest.fixture
def chat_harness(monkeypatch: pytest.MonkeyPatch) -> Iterator[ChatHarness]:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    monkeypatch.setattr(langfuse_setup, "_export_enabled", True)
    monkeypatch.setattr(langfuse_setup, "credentials", lambda: ("public-test", "secret-test"))
    provider = TracerProvider()
    sink = MemoryExporter()
    provider.add_span_processor(_ScopedBatchProcessor(MemoryExporter()))
    provider.add_span_processor(SimpleSpanProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    monkeypatch.setattr(
        "app.services.agent_chat.trace.get_tracer", lambda *_args, **_kwargs: tracer
    )
    monkeypatch.setattr(
        "app.services.agent_chat.member_repo.get",
        AsyncMock(return_value=SimpleNamespace(role="member")),
    )
    refresh = AsyncMock(return_value=True)
    monkeypatch.setattr("app.services.agent_chat.refresh_credentials", refresh)

    built = MagicMock()
    built.model_label = "qwen-plus"
    built.ledger = SpendLedger()
    built.context = ContextGauge()
    built.deps = AgentDeps()
    iteration = MagicMock()
    iteration.result = MagicMock(output="反馈整理完成", all_messages=MagicMock(return_value=[]))

    @asynccontextmanager
    async def iterate(*_args: object, **_kwargs: object) -> AsyncGenerator[MagicMock]:
        yield iteration

    built.agent.iter = iterate
    prepared = PreparedRun(
        run=MagicMock(id=uuid4(), conversation_id=None),
        agent=MagicMock(id=uuid4()),
        spec=MagicMock(trace_content="full", skip_document_text_companions=False),
        built=built,
        approvals=MagicMock(parked={}, requested=[]),
    )
    db = MagicMock(commit=AsyncMock())
    chat = ChatAgentRunner(db)
    chat.runner = MagicMock(prepare=AsyncMock(return_value=prepared), keep_plan=AsyncMock())
    finished_trace_ids: list[int] = []

    async def finish(*_args: object, **_kwargs: object) -> None:
        finished_trace_ids.append(trace.get_current_span().get_span_context().trace_id)
        assert active_export()

    chat.runner.finish = AsyncMock(side_effect=finish)
    monkeypatch.setattr(chat, "_usage", AsyncMock(return_value=None))
    harness = ChatHarness(
        chat,
        prepared,
        organization_id,
        uuid4(),
        MagicMock(id=uuid4(), full_name="QA"),
        sink,
        tracer,
        finished_trace_ids,
        refresh,
    )
    yield harness
    provider.shutdown()


async def test_plain_chat_records_session_input_output_and_finishes_inside_its_root(
    chat_harness: ChatHarness,
) -> None:
    harness = chat_harness

    async def stream(_iteration: object) -> None:
        harness.refresh.assert_awaited_once()
        assert active_export()
        with harness.tracer.start_as_current_span(
            "model",
            attributes={"gen_ai.operation.name": "chat", "gen_ai.request.model": "qwen-plus"},
        ):
            await asyncio.sleep(0)
            with harness.tracer.start_as_current_span(
                "tool", attributes={"gen_ai.tool.name": "read_plan"}
            ):
                pass

    first = await harness.run(stream)
    harness.refresh.reset_mock()
    second = await harness.run(stream, message="继续整理同一会话")
    roots = [span for span in harness.sink.spans if span.name == "chat.turn"]
    assert first.output == second.output == "反馈整理完成"
    assert len(roots) == 2
    assert roots[0].parent is None and roots[1].parent is None
    assert roots[0].context.trace_id != roots[1].context.trace_id
    assert harness.finished_trace_ids == [span.context.trace_id for span in roots]
    for root in roots:
        assert root.attributes["langfuse.session.id"] == str(harness.conversation_id)
        assert root.attributes["langfuse.user.id"] == str(harness.user.id)
        assert json.loads(root.attributes["langfuse.observation.output"]) == {
            "answer": "反馈整理完成",
            "status": "completed",
        }
        children = [
            s for s in harness.sink.spans if s.parent and s.parent.span_id == root.context.span_id
        ]
        assert any(s.name == "chat" for s in children)
    assert json.loads(roots[0].attributes["langfuse.observation.input"]) == {
        "message": "整理试玩反馈"
    }
    assert json.loads(roots[1].attributes["langfuse.observation.input"]) == {
        "message": "继续整理同一会话"
    }
    assert not active_export()


async def test_chat_none_policy_suppresses_root_and_tool_content(chat_harness: ChatHarness) -> None:
    harness = chat_harness
    harness.prepared.spec.trace_content = "none"

    async def stream(_iteration: object) -> None:
        with harness.tracer.start_as_current_span(
            "tool",
            attributes={
                "gen_ai.tool.name": "read_plan",
                "gen_ai.tool.call.arguments": '{"private":"must not export"}',
                "gen_ai.tool.call.result": "must not export",
            },
        ):
            pass

    await harness.run(stream, message="must not export")
    assert {s.name for s in harness.sink.spans} == {"chat.turn", "read_plan"}
    for span in harness.sink.spans:
        assert "langfuse.observation.input" not in span.attributes
        assert "langfuse.observation.output" not in span.attributes
        assert "must not export" not in str(span.attributes)


async def test_cancellation_finishes_and_clears_session_scope(chat_harness: ChatHarness) -> None:
    harness = chat_harness

    async def stop(_iteration: object) -> None:
        raise asyncio.CancelledError

    with pytest.raises(asyncio.CancelledError):
        await harness.run(stop)
    harness.chat.runner.finish.assert_awaited_once()
    assert harness.chat.runner.finish.await_args.kwargs["status"] is RunStatus.CANCELLED
    root = harness.sink.spans[-1]
    assert root.name == "chat.turn"
    assert json.loads(root.attributes["langfuse.observation.output"])["status"] == "cancelled"
    assert not active_export()
    before = len(harness.sink.spans)
    with harness.tracer.start_as_current_span("outside"):
        pass
    assert len(harness.sink.spans) == before


async def test_chat_inside_workflow_preserves_existing_trace_parent(
    chat_harness: ChatHarness,
) -> None:
    harness = chat_harness

    async def stream(_iteration: object) -> None:
        pass

    with (
        export_scope(harness.organization_id),
        harness.tracer.start_as_current_span("workflow") as parent,
    ):
        await harness.run(stream)
    root = next(span for span in harness.sink.spans if span.name == "chat.turn")
    assert root.context.trace_id == parent.get_span_context().trace_id
    assert root.parent.span_id == parent.get_span_context().span_id


async def test_nonstreaming_private_agent_hides_previously_recorded_parent_content(
    chat_harness: ChatHarness,
) -> None:
    harness = chat_harness
    harness.prepared.spec.trace_content = "none"

    async def answer(*_args: object, **_kwargs: object) -> MagicMock:
        with harness.tracer.start_as_current_span(
            "model",
            attributes={
                "gen_ai.operation.name": "chat",
                "gen_ai.input.messages": "private model input",
                "gen_ai.output.messages": "private model answer",
            },
        ):
            return MagicMock()

    harness.prepared.built.agent.run = answer
    with (
        export_scope(harness.organization_id),
        harness.tracer.start_as_current_span("workflow") as parent,
    ):
        set_observation_io(parent, input_value={"message": "private parent input"})
        await harness.prepared.execute(
            "private model input", message_history=[], deferred_tool_results=None
        )
        set_observation_io(parent, output_value={"answer": "private model answer"})
    assert len(harness.sink.spans) == 2
    for span in harness.sink.spans:
        assert "langfuse.observation.input" not in span.attributes
        assert "langfuse.observation.output" not in span.attributes
        assert "private" not in str(span.attributes)


async def test_chat_root_uses_guardrail_projection_instead_of_refused_raw_input(
    chat_harness: ChatHarness,
) -> None:
    harness = chat_harness
    harness.prepared.spec = AgentSpec(
        name="QA",
        capabilities=[
            CapabilityBindingSpec(id="guardrails", config={"blocked_keywords_in": "PRIVATE-CODE"})
        ],
    )

    async def stream(_iteration: object) -> None:
        pass

    await harness.run(stream, message="PRIVATE-CODE")
    root = next(s for s in harness.sink.spans if s.name == "chat.turn")
    assert json.loads(root.attributes["langfuse.observation.input"]) == {"message": REFUSED_TURN}
    assert "PRIVATE-CODE" not in str(root.attributes)


async def test_removed_member_never_opens_an_export_scope(
    chat_harness: ChatHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    harness = chat_harness
    monkeypatch.setattr("app.services.agent_chat.member_repo.get", AsyncMock(return_value=None))

    async def stream(_iteration: object) -> None:
        pytest.fail("A removed member cannot run a model")

    with pytest.raises(AuthorizationError):
        await harness.run(stream)
    harness.chat.runner.prepare.assert_not_awaited()
    harness.refresh.assert_not_awaited()
    assert harness.sink.spans == []


async def test_a_parent_with_a_private_pinned_delegate_does_not_export_its_turn(
    chat_harness: ChatHarness,
) -> None:
    harness = chat_harness
    harness.prepared.has_private_delegate = True

    async def stream(_iteration: object) -> None:
        pass

    await harness.run(stream, message="private delegated material")
    assert harness.sink.spans
    for span in harness.sink.spans:
        assert "langfuse.observation.input" not in span.attributes
        assert "langfuse.observation.output" not in span.attributes
    assert "private delegated material" not in str([s.attributes for s in harness.sink.spans])


@pytest.mark.parametrize("project_exists", [True, False])
@pytest.mark.security
async def test_project_chat_resolves_name_inside_authorized_tenant(
    chat_harness: ChatHarness, monkeypatch: pytest.MonkeyPatch, project_exists: bool
) -> None:
    harness = chat_harness
    project_id = uuid4()
    harness.prepared.project_workspace = MagicMock(
        conversation_project_id=project_id, workspace=None
    )
    get = AsyncMock(return_value=SimpleNamespace(name="小球对决") if project_exists else None)
    monkeypatch.setattr("app.services.agent_chat.project_repo.get", get)
    await harness.run(AsyncMock())
    get.assert_awaited_once_with(
        harness.chat.db, project_id, organization_id=harness.organization_id
    )
    root = next(span for span in harness.sink.spans if span.name == "chat.turn")
    assert root.attributes["langfuse.session.id"] == str(harness.conversation_id)
    assert root.attributes["langfuse.trace.metadata.business_project_id"] == str(project_id)
    if project_exists:
        assert root.attributes["langfuse.trace.metadata.business_project_name"] == "小球对决"
    else:
        assert "langfuse.trace.metadata.business_project_name" not in root.attributes


async def test_plain_chat_has_no_business_project_or_extra_lookup(
    chat_harness: ChatHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    harness = chat_harness
    get = AsyncMock()
    monkeypatch.setattr("app.services.agent_chat.project_repo.get", get)
    await harness.run(AsyncMock())
    get.assert_not_awaited()
    root = next(span for span in harness.sink.spans if span.name == "chat.turn")
    assert root.attributes["langfuse.session.id"] == str(harness.conversation_id)
    assert "langfuse.trace.metadata.business_project_id" not in root.attributes
    assert "langfuse.trace.metadata.workflow_id" not in root.attributes
