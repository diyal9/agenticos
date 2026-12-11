"""API contracts for an opted-in project's business milestone flow."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field, HttpUrl

from app.schemas.base import BaseSchema


class NodeDiscussionCreate(BaseSchema):
    title: str = Field(min_length=1, max_length=255)


class ProjectFlowCreate(BaseSchema):
    template_key: Literal["mobile-game"] = "mobile-game"


class ReviewDecisionCreate(BaseSchema):
    dimension: Literal["gameplay", "art", "performance", "overall"]
    verdict: Literal["accepted", "returned"]
    note: str = Field(default="", max_length=5000)
    expected_node_revision: int = Field(ge=0)


class BuildSignoffCreate(BaseSchema):
    build_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    expected_node_revision: int = Field(ge=0)


class ReviewDecisionRead(BaseSchema):
    id: UUID
    deliverable_id: UUID
    dimension: str
    verdict: str
    note: str
    reviewer_user_id: UUID
    reviewer_name: str | None = None
    created_at: datetime


class DeliverableVersionCreate(BaseSchema):
    kind: str = Field(min_length=1, max_length=64, pattern=r"^[a-z][a-z0-9_-]*$")
    version: str = Field(min_length=1, max_length=80)
    reference_url: HttpUrl | None = Field(default=None, max_length=2048)
    external_task_id: str | None = Field(default=None, max_length=200)
    input_versions: dict[str, str] = Field(default_factory=dict, max_length=20)
    summary: str | None = Field(default=None, max_length=5000)
    source_message_id: UUID | None = None
    expected_node_revision: int = Field(ge=0)


class DeliverableVersionRead(BaseSchema):
    id: UUID
    node_id: UUID
    kind: str
    version: str
    summary: str | None = Field(default=None, max_length=5000)
    source_message_id: UUID | None = None
    legacy_whole_node: bool = False
    source: str
    reference_url: str | None
    external_task_id: str | None
    input_versions: dict[str, str]
    created_by_user_id: UUID
    created_at: datetime
    decisions: list[ReviewDecisionRead] = Field(default_factory=list)


class PendingBuildRead(BaseSchema):
    execution_id: str
    version: str
    build_sha256: str
    created_at: datetime


class FlowNodeRead(BaseSchema):
    id: UUID
    key: str
    position: int
    required_inputs: list[str]
    conversation_id: UUID | None = None
    required_outputs: tuple[str, ...] = ()
    owner_user_id: UUID | None
    owner_name: str | None = None
    revision: int
    deliverables: list[DeliverableVersionRead] = Field(default_factory=list)
    pending_build: PendingBuildRead | None = None


class ProjectFlowRead(BaseSchema):
    id: UUID
    project_id: UUID
    template_key: str
    template_version: int
    nodes: list[FlowNodeRead]


class ExecutionStart(BaseSchema):
    objective: str = Field(min_length=1, max_length=1000)
    input_versions: dict[str, UUID] = Field(max_length=20)


class MilestoneWorkflowStart(BaseSchema):
    brief: str = Field(min_length=1, max_length=8000)
    reference: str = Field(default="", max_length=24000)


class MilestoneWorkflowRead(BaseSchema):
    id: UUID
    name: str
    run_ids: list[UUID]
    can_start: bool = Field(
        description="Live project-use and workflow-run authority for this published binding; start still validates input."
    )


class WorkflowProjectBinding(BaseSchema):
    workflow_id: UUID
    workflow_name: str
    project_id: UUID
    project_name: str


class ExecutionRecord(BaseSchema):
    id: str
    external_id: str
    objective: str
    input_versions: dict[str, UUID]
    project_provider: bool = False
    prototype_sha256: str | None = None


class ExecutionStep(BaseSchema):
    id: str
    title: str
    status: str
    dependencies: list[str] = Field(default_factory=list)


class ExecutionAttention(BaseSchema):
    step_id: str
    kind: Literal["approval", "clarification", "resume"]


class WebBuildReceipt(BaseSchema):
    target: Literal["web"]
    task: str
    prototype_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    build_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    signed_versions: dict[str, UUID]


class ExecutionView(ExecutionRecord):
    url: HttpUrl | None = None
    status: str
    steps: list[ExecutionStep] = Field(default_factory=list)
    attention: list[ExecutionAttention] = Field(default_factory=list)
    checked_at: datetime | None = None
    build_receipt: WebBuildReceipt | None = None


class ExecutionsRead(BaseSchema):
    enabled: bool
    runs: list[ExecutionView] = Field(default_factory=list)
