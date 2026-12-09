"""Read only the persisted parent and sibling call history for this dispatch."""

import json
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from app.db.session import get_worker_db_context
from app.repositories import workflow_run as run_repo
from app.services.workflow_execution import context
from app.workflows.contracts.results import Completed, Failed, NodeResult, WorkflowError


class HandoffConfig(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    caller_workflow_id: UUID = Field(
        title="Caller workflow",
        description="The workflow that must have called this run.",
        json_schema_extra={"x-resource": "workflow"},
    )
    predecessor_workflow_id: UUID | None = Field(
        default=None,
        title="Predecessor workflow",
        description="The completed sibling workflow that supplied the packet. Leave empty to check the caller input.",
        json_schema_extra={"x-resource": "workflow"},
    )


class HandoffInput(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    packet: dict[str, JsonValue] = Field(
        title="Packet", description="The structured packet to compare with the stored run history."
    )


class HandoffOutput(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    packet: dict[str, JsonValue]
    parent_run_id: UUID
    parent_workflow_version_id: UUID | None
    predecessor_run_id: UUID | None
    predecessor_workflow_version_id: UUID | None


def _unverified() -> Failed:
    return Failed(
        error=WorkflowError(
            code="WORKFLOW_HANDOFF_UNVERIFIED",
            message="The packet could not be verified against this workflow call's history.",
            bypassable=False,
        )
    )


async def handle(config: BaseModel | None, node_input: BaseModel | None) -> NodeResult:
    if not isinstance(config, HandoffConfig) or not isinstance(node_input, HandoffInput):
        return _unverified()
    current = context.current()
    async with get_worker_db_context() as db:
        parent = await run_repo.handoff_parent(
            db,
            organization_id=current.organization_id,
            child_id=current.workflow_run_id,
            workflow_id=config.caller_workflow_id,
        )
        if parent is None:
            return _unverified()
        expected = parent.input
        previous = None
        if config.predecessor_workflow_id is not None:
            previous, ambiguous = await run_repo.handoff_predecessor(
                db,
                organization_id=current.organization_id,
                parent_id=parent.id,
                workflow_id=config.predecessor_workflow_id,
            )
            if ambiguous:
                return _unverified()
            if previous is None:
                previous = await run_repo.handoff_reused_predecessor(
                    db,
                    organization_id=current.organization_id,
                    parent_id=parent.id,
                    workflow_id=config.predecessor_workflow_id,
                )
            if previous is None:
                return _unverified()
            structured = (previous.output or {}).get("structured")
            if not isinstance(structured, dict) or not isinstance(structured.get("packet"), dict):
                return _unverified()
            expected = structured["packet"]
        # Python equality treats True and 1 as equal. A verified JSON packet must preserve types.
        if json.dumps(expected, sort_keys=True) != json.dumps(node_input.packet, sort_keys=True):
            return _unverified()
        return Completed(
            output=HandoffOutput(
                packet=node_input.packet,
                parent_run_id=parent.id,
                parent_workflow_version_id=parent.workflow_version_id,
                predecessor_run_id=previous.id if previous else None,
                predecessor_workflow_version_id=previous.workflow_version_id if previous else None,
            )
        )
