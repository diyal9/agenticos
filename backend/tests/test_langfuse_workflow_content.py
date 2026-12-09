"""Actual workflow values reach spans without reopening hidden agent content."""

import asyncio
import json
from collections.abc import Generator
from dataclasses import replace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from opentelemetry import propagate
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import StatusCode
from pydantic import BaseModel

from app.core.config import settings
from app.core.langfuse_setup import _FilteredExporter, _ScopedBatchProcessor, content_scope
from app.core.permissions import AuthContext
from app.db.models.agent import AgentVersion
from app.db.models.workflow_run import NodeRun, WorkflowRun
from app.services.workflow_execution import context, dispatcher
from app.workflows.contracts.definition import NodeDefinition, NodeHandler
from app.workflows.contracts.io import Binding, NodeOutputRef, TemplateValue
from app.workflows.contracts.results import (
    Completed,
    Failed,
    NodeResult,
    Uncertain,
    Waiting,
    WorkflowError,
)
from app.workflows.graph.model import Edge, NodeInstance, NodePosition, WorkflowGraph

pytestmark = pytest.mark.anyio


class _Input(BaseModel):
    text: str
    api_key: str = "test-api-secret"


class _Output(BaseModel):
    text: str


@pytest.fixture
def traced(
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[tuple[UUID, TracerProvider, InMemorySpanExporter]]:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", True)
    provider = TracerProvider()
    sink = InMemorySpanExporter()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    tracer = provider.get_tracer(__name__)
    monkeypatch.setattr(context.trace, "get_tracer", lambda _name: tracer)
    yield organization_id, provider, sink
    provider.shutdown()


def _begun(
    organization_id: UUID, handler: NodeHandler, *, definition_id: str = "debug.echo"
) -> dispatcher.BegunAttempt:
    run_id, node_run_id, node_id = uuid4(), uuid4(), uuid4()
    definition = NodeDefinition(
        id=definition_id,
        version=1,
        name="Retest feedback",
        category="transform",
        description="A real handler boundary for tracing tests",
        kind="action",
        config_schema=None,
        input_schema=_Input,
        output_schema=_Output,
        ports=(),
        effect_kind="pure",
        retry_guarantee="idempotent",
        handler=handler,
    )
    return dispatcher.BegunAttempt(
        workflow_run_id=run_id,
        node_run_id=node_run_id,
        node_instance_id=node_id,
        organization_id=organization_id,
        attempt_id=uuid4(),
        attempt_no=1,
        handler_config=None,
        handler_input=_Input(text="Safari restart timer remains at zero"),
        definition=definition,
        handler=handler,
        dispatch_context=context.DispatchContext(
            organization_id=organization_id,
            workflow_run_id=run_id,
            node_run_id=node_run_id,
            node_instance_id=node_id,
            attempt_no=1,
            auth=AuthContext(user_id=uuid4(), organization_id=organization_id, role="member"),
            resumed_agent_run_id=None,
            node_label="Retest feedback",
            node_definition=definition_id,
        ),
        timeout_seconds=None,
        retry_guarantee="idempotent",
        dispatch_token=uuid4(),
    )


def _finished(provider: TracerProvider, sink: InMemorySpanExporter) -> tuple[ReadableSpan, ...]:
    assert provider.force_flush()
    return sink.get_finished_spans()


async def test_resolved_input_and_actual_output_are_recorded_with_secret_redaction(traced) -> None:
    organization_id, provider, sink = traced

    async def handler(_config: BaseModel | None, node_input: BaseModel | None) -> NodeResult:
        assert isinstance(node_input, _Input)
        return Completed(output=_Output(text="P1: reproduce restart timing"))

    outcome = await dispatcher.call_handler(_begun(organization_id, handler))
    assert isinstance(outcome.result, Completed)
    span = _finished(provider, sink)[0]
    assert span.attributes is not None
    recorded_input = json.loads(str(span.attributes["langfuse.observation.input"]))
    assert recorded_input["text"] == "Safari restart timer remains at zero"
    assert "test-api-secret" not in str(span.attributes)
    assert json.loads(str(span.attributes["langfuse.observation.output"])) == {
        "text": "P1: reproduce restart timing"
    }


@pytest.mark.parametrize("denial", ["graph", "nested_agent"])
async def test_content_none_cannot_leak_through_the_enclosing_workflow_step(
    traced, denial: str
) -> None:
    organization_id, provider, sink = traced

    async def handler(_config: BaseModel | None, _input: BaseModel | None) -> NodeResult:
        with content_scope(denial != "nested_agent"):
            return Completed(output=_Output(text="hidden agent answer"))

    begun = _begun(organization_id, handler)
    if denial == "graph":
        begun = replace(
            begun, dispatch_context=replace(begun.dispatch_context, trace_content_allowed=False)
        )
    outcome = await dispatcher.call_handler(begun)
    assert isinstance(outcome.result, Completed)
    span = _finished(provider, sink)[0]
    assert span.attributes is not None
    assert "langfuse.observation.input" not in span.attributes
    assert "langfuse.observation.output" not in span.attributes
    assert span.attributes["workflow.result"] == "Completed"


async def test_waiting_records_the_reason_without_the_resume_credential(traced) -> None:
    organization_id, provider, sink = traced

    async def handler(_config: BaseModel | None, _input: BaseModel | None) -> NodeResult:
        return Waiting(reason="approval", resume_token="approval-credential-not-for-tracing")

    await dispatcher.call_handler(_begun(organization_id, handler))
    span = _finished(provider, sink)[0]
    assert span.attributes is not None
    assert json.loads(str(span.attributes["langfuse.observation.output"])) == {
        "status": "waiting",
        "reason": "approval",
    }
    assert "approval-credential-not-for-tracing" not in str(span.attributes)


@pytest.mark.parametrize("failure", ["declared", "raised", "timeout"])
async def test_failure_and_timeout_results_are_captured_before_the_span_ends(
    traced, failure: str
) -> None:
    organization_id, provider, sink = traced

    async def handler(_config: BaseModel | None, _input: BaseModel | None) -> NodeResult:
        if failure == "raised":
            raise RuntimeError("https://provider.invalid?api_key=private-provider-key")
        if failure == "timeout":
            await asyncio.sleep(0.1)
        return Failed(
            error=WorkflowError(code="QA_REFUSED", message="A source version is required")
        )

    begun = _begun(organization_id, handler)
    if failure == "timeout":
        begun = replace(begun, timeout_seconds=0.001)
    outcome = await dispatcher.call_handler(begun)
    assert isinstance(outcome.result, Failed)
    span = _finished(provider, sink)[0]
    assert span.status.status_code == StatusCode.ERROR
    assert span.attributes is not None
    captured = json.loads(str(span.attributes["langfuse.observation.output"]))
    assert (
        captured["error"]["code"]
        == {
            "declared": "QA_REFUSED",
            "raised": "HANDLER_ERROR",
            "timeout": "NODE_TIMEOUT",
        }[failure]
    )
    assert "private-provider-key" not in str(span.attributes)


@pytest.mark.parametrize("tainted", [False, True])
async def test_called_workflow_parent_only_carries_stable_references(traced, tainted: bool) -> None:
    organization_id, provider, sink = traced
    called_id, workflow_id = uuid4(), uuid4()

    class CalledOutput(BaseModel):
        run_id: UUID
        status: str
        output: dict[str, str]

    class CallConfig(BaseModel):
        workflow_id: UUID
        wait: bool

    async def handler(_config: BaseModel | None, _input: BaseModel | None) -> NodeResult:
        return Completed(
            output=CalledOutput(
                run_id=called_id, status="succeeded", output={"text": "hidden child answer"}
            )
        )

    begun = replace(
        _begun(organization_id, handler, definition_id="workflow.run"),
        handler_config=CallConfig(workflow_id=workflow_id, wait=True),
    )
    if tainted:
        begun = replace(
            begun, dispatch_context=replace(begun.dispatch_context, trace_content_allowed=False)
        )
    await dispatcher.call_handler(begun)
    span = _finished(provider, sink)[0]
    assert span.attributes is not None
    expected_input: dict[str, str | bool] = {"workflow_id": str(workflow_id)}
    if not tainted:
        expected_input["wait"] = True
    assert json.loads(str(span.attributes["langfuse.observation.input"])) == expected_input
    assert json.loads(str(span.attributes["langfuse.observation.output"])) == {
        "run_id": str(called_id),
        "status": "succeeded",
    }
    assert "hidden child answer" not in str(span.attributes)
    assert "Safari restart timer remains at zero" not in str(span.attributes)
    assert "test-api-secret" not in str(span.attributes)


async def test_retry_spans_retain_the_same_admission_parent_and_distinct_attempts(traced) -> None:
    organization_id, provider, sink = traced
    carrier: dict[str, str] = {}
    with provider.get_tracer(__name__).start_as_current_span("admission") as root:
        propagate.inject(carrier)
        parent_id = root.get_span_context().span_id

    async def handler(_config: BaseModel | None, _input: BaseModel | None) -> NodeResult:
        return Completed(output=_Output(text="retested"))

    begun = _begun(organization_id, handler)
    for attempt in (1, 2):
        await dispatcher.call_handler(
            replace(
                begun,
                attempt_no=attempt,
                dispatch_context=replace(
                    begun.dispatch_context,
                    attempt_no=attempt,
                    tracing_context=carrier["traceparent"],
                ),
            )
        )
    spans = _finished(provider, sink)
    assert len(spans) == 2
    assert {span.attributes["workflow.attempt"] for span in spans if span.attributes} == {1, 2}
    assert all(span.parent and span.parent.span_id == parent_id for span in spans)
    assert spans[0].context is not None and spans[1].context is not None
    assert spans[0].context.span_id != spans[1].context.span_id


@pytest.mark.parametrize("state", ["waiting", "failed", "uncertain"])
async def test_private_called_workflow_without_a_run_id_still_shows_safe_status(
    traced, state: str
) -> None:
    organization_id, provider, sink = traced
    workflow_id = uuid4()

    class CallConfig(BaseModel):
        workflow_id: UUID
        wait: bool = True

    async def handler(_config: BaseModel | None, _input: BaseModel | None) -> NodeResult:
        if state == "waiting":
            return Waiting(reason="approval", resume_token="private-resume-credential")
        if state == "failed":
            return Failed(
                error=WorkflowError(code="PRIVATE_REFUSAL", message="private failure detail")
            )
        return Uncertain(detail="private uncertain detail")

    begun = _begun(organization_id, handler, definition_id="workflow.run")
    begun = replace(
        begun,
        handler_config=CallConfig(workflow_id=workflow_id),
        dispatch_context=replace(begun.dispatch_context, trace_content_allowed=False),
    )
    await dispatcher.call_handler(begun)
    span = _finished(provider, sink)[0]
    assert span.attributes is not None
    assert json.loads(str(span.attributes["langfuse.observation.input"])) == {
        "workflow_id": str(workflow_id)
    }
    assert json.loads(str(span.attributes["langfuse.observation.output"])) == {
        "status": "needs_attention" if state == "uncertain" else state
    }
    for hidden in [
        "approval",
        "private-resume-credential",
        "PRIVATE_REFUSAL",
        "private failure detail",
        "private uncertain detail",
        "Safari restart",
    ]:
        assert hidden not in str(span.attributes)


def _graph(*configs: dict[str, object]) -> WorkflowGraph:
    nodes = tuple(
        NodeInstance(
            id=uuid4(),
            definition_id="agent.run",
            definition_version=1,
            config=config,
            layout=NodePosition(x=0, y=0),
        )
        for config in configs
    )
    return WorkflowGraph(entry_node_id=nodes[0].id, nodes=nodes)


async def test_a_hidden_inline_agent_suppresses_the_whole_frozen_graph(
    traced, monkeypatch: pytest.MonkeyPatch
) -> None:
    organization_id, _, _ = traced
    get_versions = AsyncMock()
    monkeypatch.setattr(dispatcher.agent_repo, "get_versions_by_ids", get_versions)
    graph = _graph(
        {"inline": {"observability": {"content": "full"}}},
        {"inline": {"observability": {"content": "none"}}},
    )
    assert not await dispatcher.trace_content_allowed(
        AsyncMock(), graph, organization_id=organization_id
    )
    get_versions.assert_not_awaited()


@pytest.mark.parametrize("mode", ["full", "none", "missing"])
async def test_pinned_agent_policy_is_read_in_the_runs_organization(
    traced, monkeypatch: pytest.MonkeyPatch, mode: str
) -> None:
    organization_id, _, _ = traced
    pin, agent_id = uuid4(), uuid4()
    version = AgentVersion(
        id=pin,
        agent_id=agent_id,
        organization_id=organization_id,
        version=1,
        spec={"observability": {"content": mode}},
    )
    versions = AsyncMock(return_value={} if mode == "missing" else {pin: version})
    monkeypatch.setattr(dispatcher.agent_repo, "get_versions_by_ids", versions)
    graph = _graph({"agent": {"agent_id": str(agent_id), "version_id": str(pin)}})
    allowed = await dispatcher.trace_content_allowed(
        AsyncMock(), graph, organization_id=organization_id
    )
    assert allowed is (mode == "full")
    assert versions.await_args.kwargs["organization_id"] == organization_id


async def test_disabled_content_capture_never_loads_agent_versions(
    traced, monkeypatch: pytest.MonkeyPatch
) -> None:
    organization_id, _, _ = traced
    monkeypatch.setattr(settings, "LANGFUSE_CAPTURE_CONTENT", False)
    versions = AsyncMock()
    monkeypatch.setattr(dispatcher.agent_repo, "get_versions_by_ids", versions)
    assert not await dispatcher.trace_content_allowed(
        AsyncMock(),
        _graph({"agent": {"version_id": str(uuid4())}}),
        organization_id=organization_id,
    )
    versions.assert_not_awaited()


def _node(definition_id: str, config: dict[str, object] | None = None) -> NodeInstance:
    return NodeInstance(
        id=uuid4(),
        definition_id=definition_id,
        definition_version=1,
        config=config or {},
        layout=NodePosition(x=0, y=0),
    )


async def test_unknown_child_answers_cannot_reappear_in_direct_or_template_descendants(
    traced,
) -> None:
    organization_id, _, _ = traced
    before, call, direct, template, independent = (
        _node(kind)
        for kind in [
            "core.input",
            "workflow.run",
            "text.template",
            "text.template",
            "code.python.simple",
        ]
    )
    graph = WorkflowGraph(
        entry_node_id=before.id,
        nodes=(before, call, direct, template, independent),
        bindings=(
            Binding(
                target_node_id=direct.id,
                target_field="text",
                source=NodeOutputRef(node_id=call.id, port="out", field_path=("output", "text")),
            ),
            Binding(
                target_node_id=template.id,
                target_field="text",
                source=TemplateValue(
                    parts=("Answer: ", NodeOutputRef(node_id=direct.id, port="out"))
                ),
            ),
        ),
    )
    for hidden in (direct, template):
        assert not await dispatcher.trace_content_allowed(
            AsyncMock(), graph, organization_id=organization_id, node_id=hidden.id
        )
    for visible in (before, call, independent):
        assert await dispatcher.trace_content_allowed(
            AsyncMock(), graph, organization_id=organization_id, node_id=visible.id
        )


async def test_control_descendants_cover_implicit_merge_values(traced) -> None:
    organization_id, _, _ = traced
    call, merged = _node("workflow.run"), _node("logic.merge")
    graph = WorkflowGraph(
        entry_node_id=call.id,
        nodes=(call, merged),
        edges=(
            Edge(
                id=uuid4(),
                source_node_id=call.id,
                source_port="out",
                target_node_id=merged.id,
                target_port="in",
            ),
        ),
    )
    assert not await dispatcher.trace_content_allowed(
        AsyncMock(), graph, organization_id=organization_id, node_id=merged.id
    )


@pytest.mark.parametrize(
    "action_type,hidden", [("agent.run", True), ("workflow.run", True), ("data.value", False)]
)
async def test_python_action_aliases_do_not_bypass_content_policy(
    traced, action_type: str, hidden: bool
) -> None:
    organization_id, _, _ = traced
    script = _node(
        "code.python.actions", {"actions": {"execute": {"type": action_type, "direct": True}}}
    )
    after = _node("code.python.simple")
    graph = WorkflowGraph(
        entry_node_id=script.id,
        nodes=(script, after),
        bindings=(
            Binding(
                target_node_id=after.id,
                target_field="args",
                source=NodeOutputRef(node_id=script.id, port="out"),
            ),
        ),
    )
    for node in (script, after):
        allowed = await dispatcher.trace_content_allowed(
            AsyncMock(), graph, organization_id=organization_id, node_id=node.id
        )
        assert allowed is not hidden


async def test_fixed_python_agent_none_hides_the_whole_run(traced) -> None:
    organization_id, _, _ = traced
    script = _node(
        "code.python.actions",
        {
            "actions": {
                "private_agent": {
                    "type": "agent.run",
                    "config": {"inline": {"observability": {"content": "none"}}},
                }
            }
        },
    )
    graph = WorkflowGraph(entry_node_id=script.id, nodes=(script,))
    assert not await dispatcher.trace_content_allowed(
        AsyncMock(), graph, organization_id=organization_id
    )


@pytest.mark.parametrize("action_type,allowed", [("agent.run", False), ("data.value", True)])
async def test_admission_does_not_export_values_before_a_dynamic_agent_policy_is_known(
    traced, action_type: str, allowed: bool
) -> None:
    organization_id, _, _ = traced
    script = _node(
        "code.python.actions", {"actions": {"run": {"type": action_type, "direct": True}}}
    )
    graph = WorkflowGraph(entry_node_id=script.id, nodes=(script,))
    assert (
        await dispatcher.trace_content_allowed(AsyncMock(), graph, organization_id=organization_id)
        is allowed
    )


def _run(
    organization_id: UUID,
    graph: WorkflowGraph,
    *,
    parent: WorkflowRun | None = None,
    parent_node: NodeRun | None = None,
) -> WorkflowRun:
    return WorkflowRun(
        id=uuid4(),
        organization_id=organization_id,
        workflow_id=uuid4(),
        workflow_version_id=None,
        draft_graph_snapshot=graph.model_dump(mode="json"),
        entry_node_id=graph.entry_node_id,
        causation_run_id=parent.id if parent else None,
        parent_node_run_id=parent_node.id if parent_node else None,
    )


@pytest.mark.parametrize("source_policy", ["hidden_agent", "unknown_called_answer"])
async def test_a_new_worker_cannot_reopen_a_private_callers_content(
    traced, monkeypatch: pytest.MonkeyPatch, source_policy: str
) -> None:
    organization_id, provider, sink = traced
    first = (
        _node("agent.run", {"inline": {"observability": {"content": "none"}}})
        if source_policy == "hidden_agent"
        else _node("workflow.run")
    )
    second, descendant = _node("workflow.run"), _node("text.template")
    parent_graph = WorkflowGraph(
        entry_node_id=first.id,
        nodes=(first, second, descendant),
        bindings=(
            Binding(
                target_node_id=second.id,
                target_field="input",
                source=NodeOutputRef(node_id=first.id, port="out"),
            ),
            Binding(
                target_node_id=descendant.id,
                target_field="text",
                source=NodeOutputRef(node_id=second.id, port="out"),
            ),
        ),
    )
    parent = _run(organization_id, parent_graph)
    caller_node = NodeRun(
        id=uuid4(),
        organization_id=organization_id,
        workflow_run_id=parent.id,
        node_instance_id=second.id,
    )
    child_node = _node("data.value")
    child_graph = WorkflowGraph(entry_node_id=child_node.id, nodes=(child_node,))
    child = _run(organization_id, child_graph, parent=parent, parent_node=caller_node)
    get_run = AsyncMock(return_value=parent)
    get_node = AsyncMock(return_value=([caller_node], 1))
    monkeypatch.setattr(dispatcher.workflow_run_repo, "get_run", get_run)
    monkeypatch.setattr(dispatcher.workflow_run_repo, "list_node_runs_page", get_node)
    # The old in-process denial has ended. A later worker must recover it from rows.
    with content_scope(False):
        pass
    allowed = await dispatcher.run_trace_content_allowed(
        AsyncMock(), child, child_graph, node_id=child_node.id
    )
    assert not allowed
    get_run.assert_awaited_once()
    assert get_run.await_args.kwargs["organization_id"] == organization_id
    assert get_node.await_args.kwargs == {
        "workflow_run_id": parent.id,
        "organization_id": organization_id,
        "node_run_id": caller_node.id,
        "skip": 0,
        "limit": 1,
    }

    async def handler(_config: BaseModel | None, _input: BaseModel | None) -> NodeResult:
        return Completed(output=_Output(text="private text from the caller"))

    begun = _begun(organization_id, handler)
    begun = replace(
        begun, dispatch_context=replace(begun.dispatch_context, trace_content_allowed=allowed)
    )
    await dispatcher.call_handler(begun)
    span = _finished(provider, sink)[0]
    assert span.attributes is not None
    assert "langfuse.observation.input" not in span.attributes
    assert "langfuse.observation.output" not in span.attributes
    assert not await dispatcher.trace_content_allowed(
        AsyncMock(), parent_graph, organization_id=organization_id, node_id=second.id
    )
    assert not await dispatcher.trace_content_allowed(
        AsyncMock(), parent_graph, organization_id=organization_id, node_id=descendant.id
    )


@pytest.mark.parametrize(
    "broken",
    ["missing_run", "foreign_run", "missing_node", "foreign_node", "cycle", "missing_graph"],
)
async def test_broken_call_ancestry_hides_content_without_failing_business_execution(
    traced, monkeypatch: pytest.MonkeyPatch, broken: str
) -> None:
    organization_id, _, _ = traced
    caller = _node("workflow.run")
    graph = WorkflowGraph(entry_node_id=caller.id, nodes=(caller,))
    parent = _run(organization_id, graph)
    parent_node = NodeRun(
        id=uuid4(),
        organization_id=organization_id,
        workflow_run_id=parent.id,
        node_instance_id=caller.id,
    )
    child = _run(organization_id, graph, parent=parent, parent_node=parent_node)
    if broken == "foreign_run":
        parent.organization_id = uuid4()
    elif broken == "foreign_node":
        parent_node.organization_id = uuid4()
    elif broken == "cycle":
        parent.causation_run_id = parent.id
        parent.parent_node_run_id = parent_node.id
    get_run = AsyncMock(return_value=None if broken == "missing_run" else parent)
    get_node = AsyncMock(return_value=([], 0) if broken == "missing_node" else ([parent_node], 1))
    monkeypatch.setattr(dispatcher.workflow_run_repo, "get_run", get_run)
    monkeypatch.setattr(dispatcher.workflow_run_repo, "list_node_runs_page", get_node)
    if broken == "missing_graph":
        parent.draft_graph_snapshot = None
    assert not await dispatcher.run_trace_content_allowed(
        AsyncMock(), child, graph, node_id=caller.id
    )
