"""Server-owned Langfuse export and links, shared by API and durable workers."""

import base64
import json
import re
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import quote, urlsplit
from uuid import UUID

from opentelemetry.context import Context
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import ReadableSpan
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter, SpanExportResult
from opentelemetry.trace import Span, Status
from pydantic import BaseModel, JsonValue, TypeAdapter, ValidationError
from requests import Session

from app.core.config import settings
from app.core.redaction import scrubbed

if TYPE_CHECKING:
    from opentelemetry.sdk.trace import Span as SDKSpan

_scope: ContextVar[dict[str, str] | None] = ContextVar("langfuse_export_scope", default=None)
_export_enabled = False
_vault_credentials: tuple[str, str] | None = None
_prompt: ContextVar[dict[str, str | int] | None] = ContextVar("langfuse_prompt_scope", default=None)
_content_allowed: ContextVar[bool] = ContextVar("langfuse_content_allowed", default=True)


@dataclass
class _ContentLineage:
    denied: bool = False
    spans: list[Span] = field(default_factory=list)


_content_lineage: ContextVar[_ContentLineage | None] = ContextVar(
    "langfuse_content_lineage", default=None
)
_CONTENT_FLAG = "agenticos.content.allowed"
_CONTENT_LIMIT = 128_000
_JSON_VALUE = TypeAdapter(JsonValue)
_SECRET_FIELDS = (
    "authorization",
    "password",
    "passwd",
    "pwd",
    "passphrase",
    "secret",
    "clientsecret",
    "credential",
    "cookie",
    "setcookie",
    "privatekey",
    "apikey",
    "accesstoken",
    "refreshtoken",
    "authtoken",
    "idtoken",
    "sessiontoken",
    "token",
    "smtppassword",
)
_SECRET_KEY = re.compile(r"(?:" + "|".join(_SECRET_FIELDS) + r")$", re.IGNORECASE)
_LANGFUSE_KEY = re.compile(r"\b(?:sk|pk)-lf-[A-Za-z0-9-]+")
_SIGNED_QUERY = re.compile(r"(?i)([?&](?:x-amz-signature|x-goog-signature|signature|sig)=)[^&#\s]+")
_INLINE_SECRET = re.compile(
    r"(?im)(\b(?:"
    + "|".join("[_-]?".join(field) for field in _SECRET_FIELDS)
    + r")\b[\"']?\s*[:=]\s*)"
    r"(?:\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|[^\r\n,;&}\]]+)"
)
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
        "langfuse.trace.metadata.business_project_id",
        "langfuse.trace.metadata.business_project_name",
        "langfuse.trace.metadata.business_project_url",
        "langfuse.trace.metadata.workflow_id",
        "langfuse.trace.metadata.workflow_name",
        "langfuse.trace.metadata.workflow_version_number",
        "langfuse.trace.metadata.workflow_url",
        "langfuse.trace.metadata.workflow_run_url",
        "langfuse.trace.name",
        "langfuse.observation.metadata.node_run_id",
        "langfuse.observation.metadata.attempt",
        "langfuse.user.id",
        "langfuse.session.id",
        "agenticos.conversation_id",
        "agenticos.organization_id",
        "langfuse.trace.metadata.agent_id",
        "langfuse.observation.type",
        "gen_ai.tool.call.id",
        "gen_ai.response.id",
        "gen_ai.usage.reasoning.output_tokens",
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
    project_name: str | None = None,
    workflow_id: UUID | None = None,
    workflow_name: str | None = None,
    workflow_version_number: int | None = None,
    node_run_id: UUID | None = None,
    attempt_no: int | None = None,
) -> Generator[None]:
    """Authorize export for one server-resolved execution, never from input metadata."""
    inherited = _scope.get() or {}
    attributes = (
        dict(inherited)
        if inherited.get("agenticos.organization_id") == str(organization_id)
        else {}
    )
    attributes["agenticos.organization_id"] = str(organization_id)
    _business_attributes(
        attributes,
        project_id=project_id,
        project_name=project_name,
        workflow_id=workflow_id,
        workflow_name=workflow_name,
        workflow_run_id=workflow_run_id,
        workflow_version_id=workflow_version_id,
        workflow_version_number=workflow_version_number,
    )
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
    lineage = _content_lineage.get()
    lineage_token = _content_lineage.set(
        lineage
        if lineage is not None
        and inherited.get("agenticos.organization_id") == str(organization_id)
        else _ContentLineage()
    )
    token = _scope.set(attributes)
    try:
        yield
    finally:
        _scope.reset(token)
        _content_lineage.reset(lineage_token)


def _business_attributes(
    attributes: dict[str, str],
    *,
    project_id: UUID | None,
    project_name: str | None,
    workflow_id: UUID | None,
    workflow_name: str | None,
    workflow_run_id: UUID | None,
    workflow_version_id: UUID | None,
    workflow_version_number: int | None,
) -> None:
    """Attach trusted business context to every observation, including durable children."""
    prefix = "langfuse.trace.metadata."
    if workflow_run_id is not None and attributes.get(prefix + "workflow_run_id") != str(
        workflow_run_id
    ):
        for key in ("workflow_version_id", "workflow_version_number", "workflow_run_url"):
            attributes.pop(prefix + key, None)
    for entity, identifier, name in (
        ("business_project", project_id, project_name),
        ("workflow", workflow_id, workflow_name),
    ):
        if identifier is None:
            continue
        if attributes.get(prefix + entity + "_id") != str(identifier):
            for key in tuple(attributes):
                if key.startswith(prefix + entity + "_"):
                    del attributes[key]
        attributes[prefix + entity + "_id"] = str(identifier)
        if name is not None:
            attributes[prefix + entity + "_name"] = str(_scrub_content(name))[:256]
        else:
            attributes.pop(prefix + entity + "_name", None)
        route = "projects" if entity == "business_project" else "workflows"
        if link := _console_link(f"/{route}/{identifier}"):
            attributes[prefix + entity + "_url"] = link
    if workflow_version_id is not None and attributes.get(prefix + "workflow_version_id") != str(
        workflow_version_id
    ):
        attributes.pop(prefix + "workflow_version_number", None)
    if workflow_id is not None and workflow_version_number is not None:
        attributes[prefix + "workflow_version_number"] = str(workflow_version_number)
    if (
        workflow_id is not None
        and workflow_run_id is not None
        and (link := _console_link(f"/workflows/{workflow_id}/runs/{workflow_run_id}"))
    ):
        attributes[prefix + "workflow_run_url"] = link
    title = [
        attributes[key]
        for key in (prefix + "business_project_name", prefix + "workflow_name")
        if key in attributes
    ]
    if title:
        if version := attributes.get(prefix + "workflow_version_number"):
            title.append(f"v{version}")
        attributes["langfuse.trace.name"] = " · ".join(title)[:512]
    else:
        attributes.pop("langfuse.trace.name", None)


def _console_link(path: str) -> str | None:
    """Only send credential-free console links to the external telemetry store."""
    base = settings.FRONTEND_URL
    try:
        url = urlsplit(base)
        _ = url.port
    except ValueError:
        return None
    if (
        url.scheme not in {"http", "https"}
        or not url.hostname
        or url.username is not None
        or url.password is not None
        or url.query
        or url.fragment
        or any(ord(char) <= 32 or char == "\\" for char in base)
    ):
        return None
    return base.rstrip("/") + path


@contextmanager
def content_scope(allowed: bool) -> Generator[None]:
    """A nested agent may restrict content, never widen its caller's decision."""
    from opentelemetry import trace

    effective = _content_allowed.get() and allowed
    token = _content_allowed.set(effective)
    if not effective:
        # A workflow records its node's resolved input after its handler. Mark
        # that enclosing node too when a catalog agent resolves to content=none.
        trace.get_current_span().set_attribute(_CONTENT_FLAG, False)
        lineage = _content_lineage.get()
        if lineage is not None:
            lineage.denied = True
            # ContextVars copied into parallel tool tasks share this decision.
            # A parent must not record the hidden child's answer after it returns.
            for ancestor in lineage.spans:
                if ancestor.is_recording():
                    ancestor.set_attribute(_CONTENT_FLAG, False)
    try:
        yield
    finally:
        _content_allowed.reset(token)


def _content_enabled() -> bool:
    lineage = _content_lineage.get()
    return (
        settings.LANGFUSE_CAPTURE_CONTENT
        and _content_allowed.get()
        and (lineage is None or not lineage.denied)
    )


def _parse_content(value: JsonValue, *, serialized: bool = False) -> JsonValue:
    if isinstance(value, str) and (serialized or value.lstrip().startswith(("{", "["))):
        try:
            return _JSON_VALUE.validate_json(value)
        except ValidationError:
            pass
    return value


def _scrub_content(value: JsonValue, *, depth: int = 0) -> JsonValue:
    if depth >= 16:
        return "[truncated: nesting limit]"
    if isinstance(value, dict):
        result: dict[str, JsonValue] = {}
        for index, (key, child) in enumerate(value.items()):
            if index >= 256:
                result["_truncated"] = "item limit"
                break
            normalized = re.sub(r"[^a-zA-Z0-9]", "", key)
            safe_key = _LANGFUSE_KEY.sub("[redacted]", scrubbed(key))
            result[safe_key] = (
                "[redacted]"
                if _SECRET_KEY.search(normalized)
                else _scrub_content(child, depth=depth + 1)
            )
        return result
    if isinstance(value, list):
        items = [_scrub_content(child, depth=depth + 1) for child in value[:256]]
        if len(value) > 256:
            items.append("[truncated: item limit]")
        return items
    if isinstance(value, str):
        if value.lstrip().startswith("data:"):
            return "[omitted: inline media]"
        nested = _parse_content(value)
        if isinstance(nested, dict | list):
            return json.dumps(_scrub_content(nested, depth=depth + 1), ensure_ascii=False)
        return _INLINE_SECRET.sub(
            r'\1"[redacted]"',
            _SIGNED_QUERY.sub(r"\1[redacted]", _LANGFUSE_KEY.sub("[redacted]", scrubbed(value))),
        )
    return value


def _content_json(value: JsonValue | BaseModel) -> str:
    parsed = (
        value.model_dump(mode="json") if isinstance(value, BaseModel) else _parse_content(value)
    )
    encoded = json.dumps(_scrub_content(parsed), ensure_ascii=False, separators=(",", ":"))
    if len(encoded) > _CONTENT_LIMIT:
        return json.dumps(
            {
                "truncated": True,
                "preview": encoded[:_CONTENT_LIMIT],
                "original_chars": len(encoded),
            },
            ensure_ascii=False,
        )
    return encoded


def set_observation_io(
    span: Span,
    *,
    input_value: JsonValue | BaseModel | None = None,
    output_value: JsonValue | BaseModel | None = None,
) -> None:
    """Record bounded, credential-scrubbed JSON. None leaves that field unchanged."""
    if not _content_enabled() or (
        isinstance(span, ReadableSpan) and (span.attributes or {}).get(_CONTENT_FLAG) is False
    ):
        return
    if input_value is not None:
        span.set_attribute("langfuse.observation.input", _content_json(input_value))
    if output_value is not None:
        span.set_attribute("langfuse.observation.output", _content_json(output_value))


def set_observation_references(
    span: Span,
    *,
    workflow_id: UUID | None = None,
    run_id: UUID | None = None,
    status: str | None = None,
) -> None:
    """Keep server-validated child-run references visible even when prose is forbidden."""
    if workflow_id is not None:
        span.set_attribute("agenticos.called_workflow_id", str(workflow_id))
    if run_id is not None:
        span.set_attribute("agenticos.called_run_id", str(run_id))
    if status in _REFERENCE_STATUSES:
        span.set_attribute("agenticos.called_run_status", status)


_REFERENCE_STATUSES = frozenset(
    {
        "admitted",
        "queued",
        "running",
        "waiting",
        "waiting_approval",
        "waiting_for_user",
        "waiting_retry",
        "succeeded",
        "failed",
        "cancelled",
        "timed_out",
        "budget_exceeded",
        "needs_attention",
    }
)


def _reference_content(span: ReadableSpan) -> dict[str, str]:
    attributes = span.attributes or {}
    result: dict[str, str] = {}
    for source, target, reference_key in (
        ("agenticos.called_workflow_id", "langfuse.observation.input", "workflow_id"),
        ("agenticos.called_run_id", "langfuse.observation.output", "run_id"),
    ):
        value = attributes.get(source)
        if not isinstance(value, str):
            continue
        try:
            parsed = str(UUID(value))
        except ValueError:
            continue
        reference = {reference_key: parsed}
        status = attributes.get("agenticos.called_run_status")
        if reference_key == "run_id" and isinstance(status, str) and status in _REFERENCE_STATUSES:
            reference["status"] = status
        result[target] = json.dumps(reference)
    status = attributes.get("agenticos.called_run_status")
    if (
        "langfuse.observation.output" not in result
        and isinstance(status, str)
        and status in _REFERENCE_STATUSES
    ):
        result["langfuse.observation.output"] = json.dumps({"status": status})
    return result


def _observation_content(span: ReadableSpan) -> dict[str, str]:
    attributes = span.attributes or {}
    result = _reference_content(span)
    if not settings.LANGFUSE_CAPTURE_CONTENT or attributes.get(_CONTENT_FLAG) is not True:
        return result
    inputs = next(
        (
            (key, attributes[key])
            for key in (
                "langfuse.observation.input",
                "gen_ai.input.messages",
                "gen_ai.tool.call.arguments",
                "tool_arguments",
                "pydantic_ai.all_messages",
            )
            if key in attributes
        ),
        None,
    )
    outputs = next(
        (
            (key, attributes[key])
            for key in (
                "langfuse.observation.output",
                "gen_ai.output.messages",
                "gen_ai.tool.call.result",
                "tool_response",
                "final_result",
            )
            if key in attributes
        ),
        None,
    )
    if inputs is not None:
        parsed = _parse_content(_JSON_VALUE.validate_python(inputs[1]), serialized=True)
        if "gen_ai.input.messages" in attributes:
            request: dict[str, JsonValue] = {"messages": _parse_content(parsed)}
            for source, target in (
                ("gen_ai.system_instructions", "system_instructions"),
                ("gen_ai.tool.definitions", "tools"),
            ):
                if source in attributes:
                    request[target] = _parse_content(
                        _JSON_VALUE.validate_python(attributes[source])
                    )
            parsed = request
        result["langfuse.observation.input"] = _content_json(parsed)
    if outputs is not None:
        result["langfuse.observation.output"] = _content_json(
            _parse_content(
                _JSON_VALUE.validate_python(outputs[1]), serialized=outputs[0] != "final_result"
            )
        )
    return result


class _FilteredExporter(SpanExporter):
    """Export the configured tenant, respecting its content and credential policy."""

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
            safe_attributes.update(_observation_content(span))
            safe_attributes["langfuse.observation.metadata.content_policy"] = (
                "full_redacted"
                if settings.LANGFUSE_CAPTURE_CONTENT and attributes.get(_CONTENT_FLAG) is True
                else "none"
            )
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
                            in {
                                "workflow.admission",
                                "workflow.ai_prompt",
                                "evaluation.judge",
                                "chat.turn",
                            }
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
    def on_start(self, span: SDKSpan, parent_context: Context | None = None) -> None:
        span.set_attributes(_scope.get() or {})
        span.set_attributes(_prompt.get() or {})
        span.set_attribute(_CONTENT_FLAG, _content_enabled())
        lineage = _content_lineage.get()
        if lineage is not None:
            lineage.spans.append(span)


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
