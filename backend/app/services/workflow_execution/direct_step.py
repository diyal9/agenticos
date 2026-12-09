"""Compile a direct step test into the graph the standard dispatcher executes."""

from uuid import UUID

from pydantic import JsonValue, ValidationError

from app.services.workflow_execution.exceptions import WorkflowRunInputInvalidError
from app.workflows import _registry
from app.workflows.contracts.io import Binding, LiteralValue, output_refs, target_path
from app.workflows.graph.errors import StepNotTestableError
from app.workflows.graph.model import WorkflowGraph
from app.workflows.graph.validate import node_scope_map

DIRECT_STEPS = frozenset({"ai.prompt", "code.python.simple", "core.output"})


def direct_step_graph(
    graph: WorkflowGraph, node_id: UUID, sample: dict[str, JsonValue]
) -> WorkflowGraph:
    """Freeze one eligible handler with its authored configuration and supplied input."""
    node = graph.node_by_id.get(node_id)
    if node is None:
        raise StepNotTestableError(
            node_id=node_id, reason="unknown_step", message="This workflow has no such step"
        )
    if node.disabled or node_id in node_scope_map(graph) or node.definition_id not in DIRECT_STEPS:
        raise StepNotTestableError(
            node_id=node_id,
            reason="direct_input_unsupported",
            message="Choose an enabled model prompt, Python script or output step outside a loop",
        )
    definition = _registry.get(node.definition_id, node.definition_version)
    schema = definition.input_schema
    assert schema is not None  # All three direct handlers take a typed input.
    try:
        schema.model_validate(sample)
    except ValidationError as exc:
        raise WorkflowRunInputInvalidError(
            root="step.input",
            problems=[
                {
                    "field": ".".join(map(str, issue["loc"])),
                    "message": issue["msg"],
                    "type": issue["type"],
                }
                for issue in exc.errors(include_input=False)
            ],
        ) from exc
    bindings = []
    for binding in graph.bindings:
        if (
            binding.target_node_id != node_id
            or target_path(binding.target_field)[0] in schema.model_fields
        ):
            continue
        if output_refs(binding.source):
            raise StepNotTestableError(
                node_id=node_id,
                reason="dynamic_config",
                message="This step's configuration uses an earlier step's output",
            )
        bindings.append(binding)
    bindings.extend(
        Binding(target_node_id=node_id, target_field=name, source=LiteralValue(value=value))
        for name, value in sample.items()
    )
    # Error routing belongs to the original graph. In the direct snapshot the target's
    # last failed attempt must fail the run, even when its authored policy has an error edge.
    policy = node.policy.model_copy(update={"on_error": "fail_run"}) if node.policy else None
    return WorkflowGraph(
        entry_node_id=node_id,
        nodes=(node.model_copy(update={"pinned_output": None, "policy": policy}),),
        bindings=tuple(bindings),
    )
