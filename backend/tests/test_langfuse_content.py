"""Actual model/tool instrumentation survives the authorized, bounded export path."""

import base64
import json
from collections.abc import Sequence
from pathlib import Path
from uuid import uuid4

import pytest
import requests
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SpanExporter, SpanExportResult
from opentelemetry.trace import SpanContext, TraceFlags
from pydantic import SecretStr
from pydantic_ai import Agent
from pydantic_ai.models.instrumented import InstrumentationSettings
from pydantic_ai.models.test import TestModel

from app.core.config import settings
from app.core.langfuse_setup import (
    _CONTENT_LIMIT,
    _content_json,
    _FilteredExporter,
    _RotatingExporter,
    _ScopedBatchProcessor,
    cache_vault_credentials,
    content_scope,
    export_scope,
    set_observation_io,
    set_observation_references,
)

pytestmark = pytest.mark.anyio


class Collected(SpanExporter):
    def __init__(self) -> None:
        self.spans: list[ReadableSpan] = []

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        self.spans.extend(spans)
        return SpanExportResult.SUCCESS

    def shutdown(self) -> None:
        pass


def test_export_uses_rotated_vault_credentials_and_stops_after_revocation(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Exercise actual OTLP encoding/auth at the HTTP boundary without network access."""
    captured: list[tuple[str, bytes]] = []

    class Transport(requests.adapters.BaseAdapter):
        def send(self, request: requests.PreparedRequest, **kwargs: object) -> requests.Response:
            assert request.url == "https://tracing.example.test/api/public/otel/v1/traces"
            authorization = request.headers["Authorization"]
            assert authorization.startswith("Basic ")
            assert isinstance(request.body, bytes)
            captured.append(
                (base64.b64decode(authorization.removeprefix("Basic ")).decode(), request.body)
            )
            response = requests.Response()
            response.status_code = 200
            response.headers["Content-Type"] = "application/x-protobuf"
            response._content = b""
            response.request = request
            return response

        def close(self) -> None:
            pass

    def session() -> requests.Session:
        client = requests.Session()
        client.trust_env = False
        client.mount("https://tracing.example.test/", Transport())
        return client

    mounted_public, mounted_secret = tmp_path / "public", tmp_path / "secret"
    mounted_public.write_text("mounted-public")
    mounted_secret.write_text("mounted-secret")
    monkeypatch.setattr(settings, "LANGFUSE_CREDENTIAL_SECRET_ID", uuid4())
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY_FILE", str(mounted_public))
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY_FILE", str(mounted_secret))
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY", SecretStr("environment-public"))
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY", SecretStr("environment-secret"))
    monkeypatch.setattr(settings, "LANGFUSE_PROXY_URL", None)
    monkeypatch.setattr("app.core.langfuse_setup._vault_credentials", None)
    monkeypatch.setattr("app.core.langfuse_setup.Session", session)
    span = ReadableSpan(
        "workflow.admission",
        context=SpanContext(1, 2, is_remote=False, trace_flags=TraceFlags.SAMPLED),
        resource=Resource.create({"service.name": "credential-rotation-regression"}),
        start_time=1,
        end_time=2,
    )
    exporter = _RotatingExporter("https://tracing.example.test")
    cache_vault_credentials(("old-public", "old-secret"))
    assert exporter.export([span]) == SpanExportResult.SUCCESS
    cache_vault_credentials(("new-public", "new-secret"))
    assert exporter.export([span]) == SpanExportResult.SUCCESS
    cache_vault_credentials(None)
    assert exporter.export([span]) == SpanExportResult.FAILURE
    exporter.shutdown()

    assert [auth for auth, _ in captured] == ["old-public:old-secret", "new-public:new-secret"]
    for _, encoded in captured:
        exported = ExportTraceServiceRequest.FromString(encoded)
        sent = exported.resource_spans[0].scope_spans[0].spans[0]
        assert sent.name == "workflow.admission"
        assert int.from_bytes(sent.trace_id) == 1
        assert int.from_bytes(sent.span_id) == 2


async def test_real_instrumentation_preserves_each_model_request_and_tool_result(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id, conversation_id = uuid4(), uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    sink = Collected()
    provider = TracerProvider()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    agent = Agent(
        TestModel(custom_output_text="优先复测倒计时"),
        instructions="保留来源, 先读取任务计划。",
    )
    agent.instrument = InstrumentationSettings(tracer_provider=provider, include_content=True)

    @agent.tool_plain
    def read_retest_plan(area: str) -> str:
        return f"重开后倒计时停在零, 需要复测 {area}"

    with (
        export_scope(organization_id, session_id=conversation_id),
        tracer.start_as_current_span("chat.turn") as parent,
    ):
        set_observation_io(parent, input_value={"message": "读取计划并整理试玩反馈"})
        result = await agent.run("读取计划并整理试玩反馈")
        set_observation_io(parent, output_value={"answer": result.output})
    provider.force_flush()
    provider.shutdown()
    models = [s for s in sink.spans if "gen_ai.request.model" in (s.attributes or {})]
    tools = [s for s in sink.spans if (s.attributes or {}).get("gen_ai.tool.name")]
    assert len(models) == 2
    assert len(tools) == 1
    for span in models:
        assert "langfuse.observation.input" in span.attributes
        assert "langfuse.observation.output" in span.attributes
        assert span.context.trace_id == parent.get_span_context().trace_id
        assert span.attributes["langfuse.session.id"] == str(conversation_id)
    assert "读取计划并整理试玩反馈" in models[0].attributes["langfuse.observation.input"]
    assert "保留来源" in models[0].attributes["langfuse.observation.input"]
    assert "重开后倒计时停在零" in tools[0].attributes["langfuse.observation.output"]
    assert json.loads(tools[0].attributes["langfuse.observation.input"])["area"]
    root = next(s for s in sink.spans if s.name == "chat.turn")
    assert json.loads(root.attributes["langfuse.observation.output"]) == {
        "answer": "优先复测倒计时"
    }


def test_content_none_cannot_be_reenabled_or_reexported_by_the_enclosing_node(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    sink = Collected()
    provider = TracerProvider()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    with export_scope(organization_id), tracer.start_as_current_span("node") as node:
        set_observation_io(node, input_value="before hidden policy resolved")
        with (
            content_scope(False),
            content_scope(True),
            tracer.start_as_current_span("model") as model,
        ):
            set_observation_io(model, input_value="hidden input", output_value="hidden answer")
            model.set_attribute("gen_ai.output.messages", "raw hidden answer")
        set_observation_io(node, output_value="hidden answer returned by the handler")
    with export_scope(organization_id), tracer.start_as_current_span("independent") as independent:
        set_observation_io(independent, output_value="visible after restricted scope ends")
    provider.force_flush()
    provider.shutdown()
    for span in sink.spans[:2]:
        assert "langfuse.observation.input" not in span.attributes
        assert "langfuse.observation.output" not in span.attributes
    assert "hidden answer" not in str([s.attributes for s in sink.spans])
    assert (
        json.loads(sink.spans[-1].attributes["langfuse.observation.output"])
        == "visible after restricted scope ends"
    )


@pytest.mark.security
def test_content_scrubs_secret_fields_strings_and_signed_media_urls() -> None:
    encoded = _content_json(
        {
            "Authorization": "plain credential without a vendor shape",
            "nested": {"refresh_token": "arbitrary private value"},
            "message": "debug sk-lf-1234567890-abcdef",
            "url": "https://example.test/object?X-Amz-Signature=do-not-export&part=1",
            "image": "data:image/png;base64,do-not-export",
            "actual_feedback": "重开后倒计时停在零",
        }
    )
    assert "plain credential" not in encoded
    assert "arbitrary private value" not in encoded
    assert "sk-lf-" not in encoded
    assert "do-not-export" not in encoded
    assert "重开后倒计时停在零" in encoded
    assert "part=1" in encoded


@pytest.mark.parametrize(
    "message",
    [
        json.dumps({"password": "qa-arbitrary-private-password"}),
        json.dumps({"Authorization": "qa-arbitrary-private-password"}),
        'debug payload: {"password": "qa-arbitrary-private-password"}',
        "password: qa-arbitrary-private-password",
        "client_secret = qa-arbitrary-private-password",
        json.dumps({"pwd": "qa-arbitrary-private-password"}),
        "pwd: qa-arbitrary-private-password",
        "auth_token: qa-arbitrary-private-password",
        "id_token: qa-arbitrary-private-password",
        "token: qa-arbitrary-private-password",
    ],
)
def test_chat_and_tool_text_cannot_hide_credentials_inside_embedded_json(message: str) -> None:
    assert "qa-arbitrary-private-password" not in _content_json({"message": message})
    assert "qa-arbitrary-private-password" not in _content_json({"tool_result": message})


def test_a_hidden_workflow_call_can_show_only_validated_run_references(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id, workflow_id, run_id = uuid4(), uuid4(), uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    sink = Collected()
    provider = TracerProvider()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    with (
        export_scope(organization_id),
        content_scope(False),
        tracer.start_as_current_span("call") as span,
    ):
        span.set_attribute("langfuse.observation.input", "hidden input")
        span.set_attribute("langfuse.observation.output", "hidden child answer")
        set_observation_references(span, workflow_id=workflow_id, run_id=run_id, status="succeeded")
    provider.force_flush()
    provider.shutdown()
    exported = sink.spans[0].attributes
    assert json.loads(exported["langfuse.observation.input"]) == {"workflow_id": str(workflow_id)}
    assert json.loads(exported["langfuse.observation.output"]) == {
        "run_id": str(run_id),
        "status": "succeeded",
    }
    assert "hidden" not in str(exported)
    assert exported["langfuse.observation.metadata.content_policy"] == "none"


def test_untrusted_reference_attributes_cannot_smuggle_prose(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    sink = Collected()
    provider = TracerProvider()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    with (
        export_scope(organization_id),
        content_scope(False),
        tracer.start_as_current_span("call") as span,
    ):
        span.set_attribute("agenticos.called_run_id", "hidden answer")
        span.set_attribute("agenticos.called_workflow_id", "hidden prompt")
        set_observation_references(span, status="hidden arbitrary status")
    provider.force_flush()
    provider.shutdown()
    assert "langfuse.observation.input" not in sink.spans[0].attributes
    assert "langfuse.observation.output" not in sink.spans[0].attributes


def test_content_bounds_remain_valid_json_without_discarding_the_truncation_reason() -> None:
    value = json.loads(_content_json({"answer": "x" * (_CONTENT_LIMIT + 1)}))
    assert value["truncated"] is True
    assert value["original_chars"] > _CONTENT_LIMIT
    assert len(value["preview"]) == _CONTENT_LIMIT
    assert json.loads(_content_json("{not a json object")) == "{not a json object"
    many = json.loads(_content_json(list(range(257))))
    assert many[-1] == "[truncated: item limit]"
    many_keys = json.loads(_content_json({str(i): i for i in range(257)}))
    assert many_keys["_truncated"] == "item limit"
    from pydantic import JsonValue

    nested: JsonValue = "deep value"
    for _ in range(17):
        nested = {"child": nested}
    assert "[truncated: nesting limit]" in _content_json(nested)
    # BaseModel input uses the same JSON conversion as service node payloads.
    from pydantic import BaseModel

    class Payload(BaseModel):
        answer: str

    assert json.loads(_content_json(Payload(answer="result"))) == {"answer": "result"}


def test_a_failed_model_request_keeps_its_input_without_inventing_a_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    sink = Collected()
    source = ReadableSpan(
        "chat",
        attributes={
            "agenticos.organization_id": str(organization_id),
            "agenticos.content.allowed": True,
            "gen_ai.input.messages": '[{"role":"user","parts":[{"type":"text","content":"retest"}]}]',
        },
    )
    _FilteredExporter(sink).export([source])
    assert "retest" in sink.spans[0].attributes["langfuse.observation.input"]
    assert "langfuse.observation.output" not in sink.spans[0].attributes


def test_a_waiting_call_without_a_child_id_still_has_a_safe_status(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    sink = Collected()
    provider = TracerProvider()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    with (
        export_scope(organization_id),
        content_scope(False),
        tracer.start_as_current_span("call") as span,
    ):
        set_observation_references(span, status="waiting")
    provider.force_flush()
    provider.shutdown()
    assert json.loads(sink.spans[0].attributes["langfuse.observation.output"]) == {
        "status": "waiting"
    }


async def test_a_hidden_tool_result_does_not_reappear_in_parent_model_or_final_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    sink = Collected()
    provider = TracerProvider()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    agent = Agent(TestModel(custom_output_text="private child fact"))
    agent.instrument = InstrumentationSettings(tracer_provider=provider, include_content=True)

    @agent.tool_plain
    def read_private_plan() -> str:
        with content_scope(False):
            return "private child fact"

    with export_scope(organization_id), tracer.start_as_current_span("chat.turn") as root:
        set_observation_io(root, input_value="read plan")
        result = await agent.run("read plan")
        assert result.output == "private child fact"
        set_observation_io(root, output_value=result.output)
    with export_scope(organization_id), tracer.start_as_current_span("chat.turn") as next_turn:
        set_observation_io(next_turn, output_value="unrelated visible result")
    provider.force_flush()
    provider.shutdown()
    assert "private child fact" not in str([s.attributes for s in sink.spans])
    assert "unrelated visible result" in str([s.attributes for s in sink.spans])
