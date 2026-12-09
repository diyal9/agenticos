"""Register the read-only workflow handoff verification step."""

from app.workflows._registry import register
from app.workflows.contracts.definition import NodeDefinition, Port
from app.workflows.nodes.workflow_verify_handoff._handler import (
    HandoffConfig,
    HandoffInput,
    HandoffOutput,
    handle,
)

__all__ = ["HandoffConfig", "HandoffInput", "HandoffOutput"]

register(
    NodeDefinition(
        id="workflow.verify_handoff",
        version=1,
        name="Verify a workflow handoff",
        description="Verify a packet against the stored caller input or a completed sibling workflow output.",
        category="control",
        kind="action",
        config_schema=HandoffConfig,
        input_schema=HandoffInput,
        output_schema=HandoffOutput,
        ports=(
            Port(id="in", label="In", kind="input", schema=None),
            Port(id="out", label="Out", kind="output", schema=HandoffOutput),
        ),
        effect_kind="read",
        retry_guarantee="idempotent",
        handler=handle,
    )
)
