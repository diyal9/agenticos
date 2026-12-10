"""Project membership is distinct from access to the linked resource."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import ConfigDict, Field

from app.db.models.project_resource import ProjectResourceKind
from app.db.models.workflow_run import WorkflowRunMode, WorkflowRunStatus
from app.schemas.base import BaseSchema
from app.schemas.workflow import WorkflowLastRun


class ProjectResourceRef(BaseSchema):
    kind: ProjectResourceKind
    resource_id: UUID


class ProjectResourceRead(ProjectResourceRef):
    name: str
    description: str | None = None
    is_entrypoint: bool = False
    slug: str | None = None
    has_avatar: bool = False
    avatar_color: int | None = None


class ProjectResourceList(BaseSchema):
    items: list[ProjectResourceRead]
    total: int


class WorkflowProjectLink(BaseSchema):
    workflow_id: UUID
    project_id: UUID
    project_name: str
    is_entrypoint: bool
    active_run: WorkflowLastRun | None = None
    can_start: bool
    latest_result: WorkflowLastRun | None = None
    unscoped_active_run: WorkflowLastRun | None = None
    unscoped_result: WorkflowLastRun | None = None


class WorkflowLaunchCatalog(BaseSchema):
    bindings: list[WorkflowProjectLink]


class ProjectResourcesAdd(BaseSchema):
    resources: list[ProjectResourceRef] = Field(min_length=1, max_length=100)


class ProjectEntrypointUpdate(BaseSchema):
    workflow_id: UUID | None


class ProjectWorkflowStart(BaseSchema):
    model_config = ConfigDict(extra="forbid")

    brief: str = Field(min_length=1, max_length=8000)
    reference: str = Field(default="", max_length=24000)


class ProjectWorkflowRunRead(BaseSchema):
    id: UUID
    workflow_id: UUID
    workflow_version_id: UUID | None
    root_run_id: UUID
    causation_run_id: UUID | None
    retry_of_run_id: UUID | None = None
    depth: int
    status: WorkflowRunStatus
    triggered_by: str
    created_at: datetime


class ProjectWorkflowRead(BaseSchema):
    id: UUID
    name: str
    can_start: bool
    supports_brief_form: bool
    run_ids: list[UUID]
    runs: list[ProjectWorkflowRunRead]
    truncated: bool = False


class ProjectWorkflowTaskRun(ProjectWorkflowRunRead):
    """A native run summary; content is read through the run's own authorized API."""

    workflow_name: str
    mode: WorkflowRunMode
    source_conversation_id: UUID | None = None
    source_message_id: UUID | None = None
    can_open_conversation: bool = False
    started_at: datetime | None = None
    ended_at: datetime | None = None
    pending_action: Literal["approval", "input"] | None = None
    children: list[ProjectWorkflowTaskRun] = Field(default_factory=list)


class ProjectWorkflowTask(ProjectWorkflowTaskRun):
    children: list[ProjectWorkflowTaskRun] = Field(default_factory=list)


class ProjectWorkflowTaskList(BaseSchema):
    items: list[ProjectWorkflowTask]
    total: int


class ProjectResourceReadiness(BaseSchema):
    resource_id: UUID | None
    can_view: bool
    can_use: bool
    status: Literal[
        "ready",
        "missing_project_use",
        "missing_resource_view",
        "missing_resource_use",
        "unavailable",
    ]


class ProjectAccessReadiness(BaseSchema):
    can_view: bool
    can_use: bool


class ProjectMemberReadiness(BaseSchema):
    user_id: UUID
    project: ProjectAccessReadiness
    default_agent: ProjectResourceReadiness | None
    entrypoint_workflow: ProjectResourceReadiness | None


class ProjectResourceReadinessList(BaseSchema):
    items: list[ProjectMemberReadiness]
