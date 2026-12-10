"""Tenant-scoped template storage; versions are append-only."""

from uuid import UUID

from pydantic import JsonValue
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.workflow_template import WorkflowTemplate, WorkflowTemplateVersion


async def get(
    db: AsyncSession, template_id: UUID, *, organization_id: UUID, lock: bool = False
) -> WorkflowTemplate | None:
    query = select(WorkflowTemplate).where(
        WorkflowTemplate.id == template_id, WorkflowTemplate.organization_id == organization_id
    )
    result = await db.execute(query.with_for_update() if lock else query)
    return result.scalar_one_or_none()


async def list_for_workflows(
    db: AsyncSession, *, organization_id: UUID, workflow_ids: list[UUID], include_archived: bool
) -> list[WorkflowTemplate]:
    query = select(WorkflowTemplate).where(
        WorkflowTemplate.organization_id == organization_id,
        WorkflowTemplate.source_workflow_id.in_(workflow_ids),
    )
    if not include_archived:
        query = query.where(WorkflowTemplate.archived.is_(False))
    result = await db.execute(query.order_by(WorkflowTemplate.name, WorkflowTemplate.id))
    return list(result.scalars())


async def source_ids(db: AsyncSession, *, organization_id: UUID) -> list[UUID]:
    result = await db.execute(
        select(WorkflowTemplate.source_workflow_id)
        .where(WorkflowTemplate.organization_id == organization_id)
        .distinct()
    )
    return list(result.scalars())


async def versions(
    db: AsyncSession, *, organization_id: UUID, template_id: UUID
) -> list[WorkflowTemplateVersion]:
    result = await db.execute(
        select(WorkflowTemplateVersion)
        .where(
            WorkflowTemplateVersion.organization_id == organization_id,
            WorkflowTemplateVersion.template_id == template_id,
        )
        .order_by(WorkflowTemplateVersion.version.desc())
    )
    return list(result.scalars())


async def create(
    db: AsyncSession,
    *,
    organization_id: UUID,
    source_workflow_id: UUID,
    name: str,
    description: str | None,
) -> WorkflowTemplate:
    row = WorkflowTemplate(
        organization_id=organization_id,
        source_workflow_id=source_workflow_id,
        name=name,
        description=description,
        archived=False,
        current_version=1,
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return row


async def append_version(
    db: AsyncSession,
    *,
    template: WorkflowTemplate,
    version: int,
    source_version_id: UUID,
    note: str | None,
    document: dict[str, JsonValue],
) -> WorkflowTemplateVersion:
    row = WorkflowTemplateVersion(
        organization_id=template.organization_id,
        template_id=template.id,
        version=version,
        source_version_id=source_version_id,
        note=note,
        document=document,
    )
    db.add(row)
    template.current_version = version
    await db.flush()
    await db.refresh(row)
    return row


async def set_archived(
    db: AsyncSession, *, template: WorkflowTemplate, archived: bool
) -> WorkflowTemplate:
    template.archived = archived
    await db.flush()
    await db.refresh(template)
    return template


async def count_for_workflow(db: AsyncSession, *, organization_id: UUID, workflow_id: UUID) -> int:
    return (
        await db.scalar(
            select(func.count())
            .select_from(WorkflowTemplate)
            .where(
                WorkflowTemplate.organization_id == organization_id,
                WorkflowTemplate.source_workflow_id == workflow_id,
            )
        )
        or 0
    )
