"""Organization templates are frozen portable definitions, never runnable tasks."""

from datetime import datetime
from uuid import UUID

from pydantic import ConfigDict, Field

from app.schemas.base import BaseSchema


class WorkflowTemplateCreate(BaseSchema):
    model_config = ConfigDict(extra="forbid")

    workflow_id: UUID
    name: str = Field(min_length=1, max_length=128)
    description: str | None = Field(default=None, max_length=2000)
    note: str | None = Field(default=None, max_length=500)


class WorkflowTemplateVersionCreate(BaseSchema):
    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1)
    note: str | None = Field(default=None, max_length=500)


class WorkflowTemplateUpdate(BaseSchema):
    model_config = ConfigDict(extra="forbid")

    archived: bool


class WorkflowTemplateInstantiate(BaseSchema):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1)
    name: str = Field(min_length=1, max_length=128)


class WorkflowTemplateVersionRead(BaseSchema):
    version: int
    source_version_id: UUID
    note: str | None = None
    created_at: datetime | None = None


class WorkflowTemplateRead(BaseSchema):
    id: UUID
    name: str
    description: str | None = None
    source_workflow_id: UUID
    current_version: int
    archived: bool
    can_edit: bool
    versions: list[WorkflowTemplateVersionRead]


class WorkflowTemplateList(BaseSchema):
    items: list[WorkflowTemplateRead]
    total: int
