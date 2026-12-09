"""Server-owned Langfuse export and links, shared by API and durable workers."""

import base64
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import quote, urlsplit
from uuid import UUID

from opentelemetry.context import Context
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import ReadableSpan
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter, SpanExportResult
from opentelemetry.trace import Status
from requests import Session

from app.core.config import settings

if TYPE_CHECKING:
    from opentelemetry.sdk.trace import Span

_scope: ContextVar[dict[str, str] | None] = ContextVar("langfuse_export_scope", default=None)
_export_enabled = False
_vault_credentials: tuple[str, str] | None = None
_prompt: ContextVar[dict[str, str | int] | None] = ContextVar("langfuse_prompt_scope", default=None)
_SAFE_ATTRIBUTES = frozenset(
    {
        "gen_ai.system",
        "gen_ai.provider.name",
        "gen_ai.request.model",
        "gen_ai.response.model",
        "gen_ai.operation.name",
        "gen_ai.usage.input_tokens",
        "gen_ai.usage.output_tokens",
        "gen_ai.usage.cache_read.input_tokens",
        "gen_ai.tool.name",
        "tool_name",
        "langfuse.prompt.name",
        "langfuse.prompt.version",
        "prompt_sha256",
        "workflow.run_id",
        "workflow.node_id",
        "workflow.attempt",
        "workflow.definition",
        "workflow.label",
        "workflow.result",
        "evaluation.answer_run_id",
        "langfuse.trace.metadata.workflow_run_id",
        "langfuse.trace.metadata.workflow_version_id",
        "langfuse.trace.metadata.project_id",
        "langfuse.observation.metadata.node_run_id",
        "langfuse.observation.metadata.attempt",
        "langfuse.user.id",
        "langfuse.session.id",
        "agenticos.conversation_id",
        "agenticos.organization_id",
    }
)


@contextmanager
def export_scope(
    organization_id: UUID,
    *,
    session_id: UUID | None = None,
    workflow_run_id: UUID | None = None,
    workflow_version_id: UUID | None = None,
    user_id: UUID | None = None,
    project_id: UUID | None = None,
    node_run_id: UUID | None = None,
    attempt_no: int | None = None,
) -> Generator[None]:
    """Authorize export for one server-resolved execution, never from input metadata."""
    attributes = {"agenticos.organization_id": str(organization_id)}
    if session_id:
        attributes["langfuse.session.id"] = str(session_id)
        # Logfire scrubs keys containing 'session'. This is the same public
        # conversation UUID under a dedicated key, never a login token.
        attributes["agenticos.conversation_id"] = str(session_id)
    if workflow_run_id:
        attributes["langfuse.trace.metadata.workflow_run_id"] = str(workflow_run_id)
    if workflow_version_id:
        attributes["langfuse.trace.metadata.workflow_version_id"] = str(workflow_version_id)
    if user_id:
        attributes["langfuse.user.id"] = str(user_id)
    if project_id:
        attributes["langfuse.trace.metadata.project_id"] = str(project_id)
    if node_run_id:
        attributes["langfuse.observation.metadata.node_run_id"] = str(node_run_id)
    if attempt_no is not None:
        attributes["langfuse.observation.metadata.attempt"] = str(attempt_no)
    token = _scope.set(attributes)
    try:
        yield
    finally:
        _scope.reset(token)


class _FilteredExporter(SpanExporter):
    """Only the configured tenant's timing and usage leave the application."""

    def __init__(self, exporter: SpanExporter) -> None:
        self.exporter = exporter

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        selected = []
        for span in spans:
            attributes = span.attributes or {}
            if attributes.get("logfire.span_type") in {"pending_span", "log"}:
                continue
            if attributes.get("agenticos.organization_id") != str(
                settings.LANGFUSE_ORGANIZATION_ID
            ):
                continue
            safe_attributes = {
                key: value for key, value in attributes.items() if key in _SAFE_ATTRIBUTES
            }
            if conversation_id := attributes.get("agenticos.conversation_id"):
                safe_attributes["langfuse.session.id"] = conversation_id
            selected.append(
                ReadableSpan(
                    name=str(
                        attributes.get("workflow.label")
                        or attributes.get("gen_ai.tool.name")
                        or attributes.get("tool_name")
                        or attributes.get("gen_ai.operation.name")
                        or (
                            span.name
                            if span.name
                            in {"workflow.admission", "workflow.ai_prompt", "evaluation.judge"}
                            else "operation"
                        )
                    ),
                    context=span.context,
                    parent=span.parent,
                    resource=span.resource,
                    attributes=safe_attributes,
                    events=(),
                    links=(),
                    kind=span.kind,
                    status=Status(span.status.status_code),
                    start_time=span.start_time,
                    end_time=span.end_time,
                    instrumentation_scope=span.instrumentation_scope,
                )
            )
        return self.exporter.export(selected) if selected else SpanExportResult.SUCCESS

    def shutdown(self) -> None:
        self.exporter.shutdown()


class _ScopedBatchProcessor(BatchSpanProcessor):
    def on_start(self, span: Span, parent_context: Context | None = None) -> None:
        span.set_attributes(_scope.get() or {})
        span.set_attributes(_prompt.get() or {})


@contextmanager
def prompt_scope(name: str, version: int, sha256: str) -> Generator[None]:
    """Associate actual generation children with the pinned workflow Prompt."""
    token = _prompt.set(
        {"langfuse.prompt.name": name, "langfuse.prompt.version": version, "prompt_sha256": sha256}
    )
    try:
        yield
    finally:
        _prompt.reset(token)


def credentials() -> tuple[str, str] | None:
    """Read mounted deployment Secrets without copying them into application data."""
    if settings.LANGFUSE_CREDENTIAL_SECRET_ID is not None:
        return _vault_credentials
    public = (
        Path(settings.LANGFUSE_PUBLIC_KEY_FILE).read_text().strip()
        if settings.LANGFUSE_PUBLIC_KEY_FILE
        else settings.LANGFUSE_PUBLIC_KEY.get_secret_value()
        if settings.LANGFUSE_PUBLIC_KEY
        else ""
    )
    secret = (
        Path(settings.LANGFUSE_SECRET_KEY_FILE).read_text().strip()
        if settings.LANGFUSE_SECRET_KEY_FILE
        else settings.LANGFUSE_SECRET_KEY.get_secret_value()
        if settings.LANGFUSE_SECRET_KEY
        else ""
    )
    if not public and not secret:
        return None
    if not public or not secret:
        raise ValueError("Both Langfuse credential fields are required")
    return public, secret


def langfuse_base_url() -> str | None:
    """A deployment-configured HTTPS destination, never an end-user URL."""
    if not settings.LANGFUSE_BASE_URL:
        return None
    parsed = urlsplit(settings.LANGFUSE_BASE_URL)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("LANGFUSE_BASE_URL must be an HTTPS base URL without credentials or query")
    return settings.LANGFUSE_BASE_URL.rstrip("/")


def span_processor() -> BatchSpanProcessor | None:
    """Attach one asynchronous exporter to the existing tracing provider."""
    global _export_enabled
    base = langfuse_base_url()
    keys = credentials()
    if base is None or (keys is None and settings.LANGFUSE_CREDENTIAL_SECRET_ID is None):
        return None
    if settings.LANGFUSE_ORGANIZATION_ID is None:
        raise ValueError("LANGFUSE_ORGANIZATION_ID is required for export")
    _export_enabled = True
    return _ScopedBatchProcessor(_FilteredExporter(_RotatingExporter(base)))


def cache_vault_credentials(value: tuple[str, str] | None) -> None:
    """Replace the process-only credential after an authorized Vault read."""
    global _vault_credentials
    _vault_credentials = value


class _RotatingExporter(SpanExporter):
    """Resolve Authorization per batch so a Vault rotation reaches both processes."""

    def __init__(self, base_url: str) -> None:
        self.base_url = base_url

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        keys = credentials()
        if keys is None:
            return SpanExportResult.FAILURE
        auth = base64.b64encode(f"{keys[0]}:{keys[1]}".encode()).decode()
        with Session() as session:
            if settings.LANGFUSE_PROXY_URL:
                session.proxies = {"https": settings.LANGFUSE_PROXY_URL}
                session.trust_env = False
            exporter = OTLPSpanExporter(
                endpoint=f"{self.base_url}/api/public/otel/v1/traces",
                headers={"Authorization": f"Basic {auth}", "x-langfuse-ingestion-version": "4"},
                timeout=5,
                session=session,
            )
            try:
                return exporter.export(spans)
            finally:
                exporter.shutdown()

    def shutdown(self) -> None:
        """Each batch closes its own transport."""


def active_export() -> bool:
    """Whether this execution is admitted to a configured Langfuse exporter."""
    return (
        _export_enabled
        and credentials() is not None
        and (_scope.get() or {}).get("agenticos.organization_id")
        == str(settings.LANGFUSE_ORGANIZATION_ID)
    )


def langfuse_trace_url(trace_id: str | None, *, organization_id: UUID) -> str | None:
    """Resolve only runs belonging to the organization owning the export Secret."""
    if (
        not isinstance(trace_id, str)
        or len(trace_id) != 32
        or any(char not in "0123456789abcdef" for char in trace_id)
        or not settings.LANGFUSE_PROJECT_ID
        or organization_id != settings.LANGFUSE_ORGANIZATION_ID
    ):
        return None
    base = langfuse_base_url()
    if base is None:
        return None
    return f"{base}/project/{quote(settings.LANGFUSE_PROJECT_ID, safe='')}/traces/{trace_id}"
