"""Tenant-filtered OTLP export and mounted-secret configuration."""

from pathlib import Path
from unittest.mock import Mock, patch
from uuid import uuid4

import pytest
from opentelemetry import propagate, trace
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor, SpanExportResult
from pydantic import SecretStr

from app.core.config import settings
from app.core.langfuse_setup import (
    _FilteredExporter,
    _RotatingExporter,
    _ScopedBatchProcessor,
    active_export,
    credentials,
    export_scope,
    langfuse_base_url,
    langfuse_trace_url,
    prompt_scope,
    span_processor,
)
from app.core.permissions import AuthContext
from app.services.workflow_execution.context import DispatchContext, dispatching_as


def test_mounted_credentials_and_links(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    organization_id = uuid4()
    public = tmp_path / "public"
    secret = tmp_path / "secret"
    public.write_text("public-test\n")
    secret.write_text("secret-test\n")
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY_FILE", str(public))
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY_FILE", str(secret))
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", "https://tracing.example.test")
    monkeypatch.setattr(settings, "LANGFUSE_PROJECT_ID", "project")
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    assert credentials() == ("public-test", "secret-test")
    assert langfuse_trace_url("a" * 32, organization_id=organization_id).endswith(
        "/traces/" + "a" * 32
    )
    assert langfuse_trace_url("a" * 32, organization_id=uuid4()) is None
    assert langfuse_trace_url("not-a-trace", organization_id=organization_id) is None


@pytest.mark.security
def test_export_drops_other_tenants_and_content(monkeypatch: pytest.MonkeyPatch) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    transport = Mock()
    transport.export.return_value = SpanExportResult.SUCCESS
    exporter = _FilteredExporter(transport)
    spans = [
        ReadableSpan(
            "model",
            attributes={
                "agenticos.organization_id": str(organization_id),
                "gen_ai.usage.input_tokens": 12,
                "gen_ai.input.messages": "private content",
                "langfuse.prompt.version": 2,
                "langfuse.session.id": "[Scrubbed due to 'session']",
                "agenticos.conversation_id": "public-conversation-id",
            },
        ),
        ReadableSpan("other", attributes={"agenticos.organization_id": str(uuid4())}),
    ]
    assert exporter.export(spans) == SpanExportResult.SUCCESS
    sent = transport.export.call_args.args[0]
    assert len(sent) == 1
    assert sent[0].attributes["gen_ai.usage.input_tokens"] == 12
    assert sent[0].attributes["langfuse.prompt.version"] == 2
    assert "gen_ai.input.messages" not in sent[0].attributes
    assert sent[0].attributes["langfuse.session.id"] == "public-conversation-id"


def test_scope_preserves_parent_and_session_without_leaking_after_exit() -> None:
    transport = Mock()
    provider = TracerProvider()
    processor = _ScopedBatchProcessor(transport)
    provider.add_span_processor(processor)
    captured = Mock()
    provider.add_span_processor(SimpleSpanProcessor(captured))
    tracer = provider.get_tracer(__name__)
    organization_id, session_id = uuid4(), uuid4()
    with (
        export_scope(organization_id, session_id=session_id),
        prompt_scope("feedback/retest", 2, "checksum"),
        tracer.start_as_current_span("step") as parent,
        tracer.start_as_current_span("tool"),
    ):
        assert (
            trace.get_current_span().get_span_context().trace_id
            == parent.get_span_context().trace_id
        )
    with tracer.start_as_current_span("outside"):
        pass
    sent = [call.args[0][0] for call in captured.export.call_args_list]
    assert sent[0].parent.span_id == sent[1].context.span_id
    assert sent[0].attributes["langfuse.session.id"] == str(session_id)
    assert sent[0].attributes["langfuse.prompt.name"] == "feedback/retest"
    assert sent[0].attributes["langfuse.prompt.version"] == 2
    assert "agenticos.organization_id" not in sent[2].attributes
    assert "langfuse.prompt.name" not in sent[2].attributes
    provider.shutdown()


def test_durable_step_restores_admission_parent_and_tool_children() -> None:
    provider = TracerProvider()
    captured = Mock()
    provider.add_span_processor(SimpleSpanProcessor(captured))
    tracer = provider.get_tracer(__name__)
    carrier: dict[str, str] = {}
    with tracer.start_as_current_span("admission") as admission:
        propagate.inject(carrier)
    organization_id = uuid4()
    context = DispatchContext(
        organization_id=organization_id,
        workflow_run_id=uuid4(),
        node_run_id=uuid4(),
        node_instance_id=uuid4(),
        attempt_no=2,
        auth=AuthContext(user_id=uuid4(), organization_id=organization_id, role="member"),
        resumed_agent_run_id=None,
        tracing_context=carrier["traceparent"],
        node_label="Retest priority",
    )
    with (
        patch("app.services.workflow_execution.context.trace.get_tracer", return_value=tracer),
        dispatching_as(context),
        tracer.start_as_current_span("model"),
        tracer.start_as_current_span("tool"),
    ):
        pass
    sent = [call.args[0][0] for call in captured.export.call_args_list]
    root, tool, model, step = sent
    assert step.context.trace_id == admission.get_span_context().trace_id
    assert step.parent.span_id == root.context.span_id
    assert model.parent.span_id == step.context.span_id
    assert tool.parent.span_id == model.context.span_id
    assert step.attributes["workflow.attempt"] == 2
    provider.shutdown()


@pytest.mark.security
def test_credential_refusal_and_environment_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY_FILE", None)
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY_FILE", None)
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY", None)
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY", None)
    assert credentials() is None
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY", SecretStr("public-test"))
    with pytest.raises(ValueError, match="Both Langfuse"):
        credentials()
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY", SecretStr("secret-test"))
    assert credentials() == ("public-test", "secret-test")


@pytest.mark.parametrize(
    "base",
    [
        "http://example.test",
        "https://user:secret@example.test",
        "https://example.test?key=x",
        "https://example.test#fragment",
    ],
)
def test_invalid_endpoint_refused(monkeypatch: pytest.MonkeyPatch, base: str) -> None:
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", base)
    with pytest.raises(ValueError, match="HTTPS base URL"):
        langfuse_base_url()


def test_export_configuration_and_shutdown(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.core.langfuse_setup._export_enabled", False)
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", None)
    with patch("app.core.langfuse_setup.credentials", return_value=None):
        assert span_processor() is None
        assert langfuse_base_url() is None
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", "https://tracing.example.test")
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", None)
    with patch("app.core.langfuse_setup.credentials", return_value=("public-test", "secret-test")):
        with pytest.raises(ValueError, match="LANGFUSE_ORGANIZATION_ID"):
            span_processor()
        monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", uuid4())
        with patch("app.core.langfuse_setup.OTLPSpanExporter") as exporter:
            processor = span_processor()
            assert processor is not None
            exporter.return_value.export.return_value = SpanExportResult.SUCCESS
            assert (
                _RotatingExporter("https://tracing.example.test").export([])
                == SpanExportResult.SUCCESS
            )
            assert exporter.call_args.kwargs["headers"]["x-langfuse-ingestion-version"] == "4"
            processor.shutdown()
            exporter.return_value.shutdown.assert_called_once()


def test_scope_export_policy_and_required_link_fields(monkeypatch: pytest.MonkeyPatch) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_PROJECT_ID", "project")
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", None)
    monkeypatch.setattr("app.core.langfuse_setup._export_enabled", True)
    with patch("app.core.langfuse_setup.credentials", return_value=("public", "secret")):
        assert not active_export()
        with export_scope(
            organization_id,
            workflow_run_id=uuid4(),
            workflow_version_id=uuid4(),
            user_id=uuid4(),
            project_id=uuid4(),
            node_run_id=uuid4(),
            attempt_no=2,
        ):
            assert active_export()
        with export_scope(uuid4()):
            assert not active_export()
    with (
        patch("app.core.langfuse_setup.credentials", return_value=None),
        export_scope(organization_id),
    ):
        assert not active_export()
    assert langfuse_trace_url("a" * 32, organization_id=organization_id) is None
    assert langfuse_trace_url(None, organization_id=organization_id) is None
    assert langfuse_trace_url("g" * 32, organization_id=organization_id) is None
    monkeypatch.setattr(settings, "LANGFUSE_PROJECT_ID", None)
    assert langfuse_trace_url("a" * 32, organization_id=organization_id) is None


def test_exporter_skips_pending_logs_and_uses_rotated_proxy_auth(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_PROXY_URL", "http://proxy.example.test:18886")
    transport = Mock()
    filtered = _FilteredExporter(transport)
    assert filtered.export([]) == SpanExportResult.SUCCESS
    assert (
        filtered.export([ReadableSpan("pending", attributes={"logfire.span_type": "pending_span"})])
        == SpanExportResult.SUCCESS
    )
    transport.export.assert_not_called()
    transport.export.return_value = SpanExportResult.SUCCESS
    assert (
        filtered.export(
            [
                ReadableSpan(
                    "workflow.admission",
                    attributes={"agenticos.organization_id": str(organization_id)},
                )
            ]
        )
        == SpanExportResult.SUCCESS
    )
    filtered.shutdown()
    transport.shutdown.assert_called_once()
    with patch("app.core.langfuse_setup.credentials", return_value=None):
        assert (
            _RotatingExporter("https://tracing.example.test").export([]) == SpanExportResult.FAILURE
        )
    with (
        patch("app.core.langfuse_setup.credentials", return_value=("public", "replacement")),
        patch("app.core.langfuse_setup.OTLPSpanExporter") as exporter,
        patch("app.core.langfuse_setup.Session") as session,
    ):
        exporter.return_value.export.return_value = SpanExportResult.SUCCESS
        assert (
            _RotatingExporter("https://tracing.example.test").export([]) == SpanExportResult.SUCCESS
        )
        assert session.return_value.__enter__.return_value.proxies == {
            "https": "http://proxy.example.test:18886"
        }
        assert session.return_value.__enter__.return_value.trust_env is False
        exporter.return_value.shutdown.assert_called_once()


@pytest.mark.security
def test_unconfigured_exporter_and_secret_only_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "LANGFUSE_CREDENTIAL_SECRET_ID", None)
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", "https://tracing.example.test")
    with patch("app.core.langfuse_setup.credentials", return_value=None):
        assert span_processor() is None
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY_FILE", None)
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY_FILE", None)
    monkeypatch.setattr(settings, "LANGFUSE_PUBLIC_KEY", None)
    monkeypatch.setattr(settings, "LANGFUSE_SECRET_KEY", SecretStr("secret"))
    with pytest.raises(ValueError, match="Both Langfuse"):
        credentials()


@pytest.mark.security
def test_vault_bootstrap_attaches_export_before_secret_resolution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "LANGFUSE_CREDENTIAL_SECRET_ID", uuid4())
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", uuid4())
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", "https://tracing.example.test")
    monkeypatch.setattr("app.core.langfuse_setup._vault_credentials", None)
    monkeypatch.setattr("app.core.langfuse_setup._export_enabled", False)
    processor = span_processor()
    assert processor is not None
    assert not active_export()
    processor.shutdown()
