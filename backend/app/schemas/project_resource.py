"""Project membership is distinct from access to the linked resource."""

from typing import Literal
from uuid import UUID

from pydantic import Field

from app.db.models.project_resource import ProjectResourceKind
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
