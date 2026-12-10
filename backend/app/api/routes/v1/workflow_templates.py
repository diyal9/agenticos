"""Team templates inherit the source workflow's resource authority."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, status

from app.api.deps import Auth, WorkflowTemplateSvc, require
from app.core.permissions import Perm
from app.schemas.workflow_portable import WorkflowImported
from app.schemas.workflow_template import (
    WorkflowTemplateCreate,
    WorkflowTemplateInstantiate,
    WorkflowTemplateList,
    WorkflowTemplateRead,
    WorkflowTemplateUpdate,
    WorkflowTemplateVersionCreate,
)

router = APIRouter()


@router.get(
    "", response_model=WorkflowTemplateList, dependencies=[Depends(require(Perm.WORKFLOWS_VIEW))]
)
async def list_templates(
    service: WorkflowTemplateSvc, ctx: Auth, include_archived: bool = False
) -> Any:
    """Templates whose source workflows are visible; archived templates are opt-in."""
    return await service.list(ctx, include_archived=include_archived)


@router.post(
    "",
    response_model=WorkflowTemplateRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require(Perm.WORKFLOWS_CREATE))],
)
async def create_template(
    data: WorkflowTemplateCreate, service: WorkflowTemplateSvc, ctx: Auth
) -> Any:
    """Freeze a portable snapshot of a published source this member may edit."""
    return await service.create(ctx, data)


@router.post(
    "/{template_id}/versions",
    response_model=WorkflowTemplateRead,
    status_code=status.HTTP_201_CREATED,
)
async def append_version(
    template_id: UUID, data: WorkflowTemplateVersionCreate, service: WorkflowTemplateSvc, ctx: Auth
) -> Any:
    """Append the source's current publication; stale updates conflict without writing."""
    return await service.append_version(ctx, template_id, data)


@router.patch("/{template_id}", response_model=WorkflowTemplateRead)
async def update_template(
    template_id: UUID, data: WorkflowTemplateUpdate, service: WorkflowTemplateSvc, ctx: Auth
) -> Any:
    """Archive or restore the template without changing its history or instances."""
    return await service.update(ctx, template_id, data)


@router.post(
    "/{template_id}/instantiate",
    response_model=WorkflowImported,
    status_code=status.HTTP_201_CREATED,
)
async def instantiate_template(
    template_id: UUID, data: WorkflowTemplateInstantiate, service: WorkflowTemplateSvc, ctx: Auth
) -> Any:
    """Create an independent draft and return every resource binding to choose again."""
    return await service.instantiate(ctx, template_id, data)
