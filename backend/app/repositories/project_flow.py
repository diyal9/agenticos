"""Tenant-scoped storage for project business flow and immutable review evidence."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.project_flow import (
    DeliverableVersion,
    FlowNode,
    ProjectFlow,
    ReviewDecision,
)


async def get_flow(
    db: AsyncSession, *, organization_id: UUID, project_id: UUID
) -> ProjectFlow | None:
    result = await db.execute(
        select(ProjectFlow).where(
            ProjectFlow.organization_id == organization_id, ProjectFlow.project_id == project_id
        )
    )
    return result.scalar_one_or_none()


async def native_run_milestone(
    db: AsyncSession, *, organization_id: UUID, project_id: UUID, workflow_id: UUID, run_id: UUID
) -> str | None:
    """Find the node holding this exact server-written launch receipt in this project."""
    return await db.scalar(
        select(FlowNode.key)
        .join(ProjectFlow, ProjectFlow.id == FlowNode.flow_id)
        .where(
            FlowNode.organization_id == organization_id,
            ProjectFlow.organization_id == organization_id,
            ProjectFlow.project_id == project_id,
            FlowNode.executions.contains(
                [{"native_workflow_id": str(workflow_id), "native_run_id": str(run_id)}]
            ),
        )
    )


async def create_flow(db: AsyncSession, *, organization_id: UUID, project_id: UUID) -> ProjectFlow:
    row = ProjectFlow(
        organization_id=organization_id,
        project_id=project_id,
        template_key="mobile-game",
        template_version=1,
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return row


async def create_node(
    db: AsyncSession,
    *,
    organization_id: UUID,
    flow_id: UUID,
    key: str,
    position: int,
    required_inputs: list[str],
) -> FlowNode:
    row = FlowNode(
        organization_id=organization_id,
        flow_id=flow_id,
        key=key,
        position=position,
        required_inputs=required_inputs,
        revision=0,
    )
    db.add(row)
    await db.flush()
    await db.refresh(row)
    return row


async def nodes(db: AsyncSession, *, organization_id: UUID, flow_id: UUID) -> list[FlowNode]:
    result = await db.execute(
        select(FlowNode)
        .where(FlowNode.organization_id == organization_id, FlowNode.flow_id == flow_id)
        .order_by(FlowNode.position)
    )
    return list(result.scalars().all())


async def deliverables(
    db: AsyncSession, *, organization_id: UUID, node_ids: Sequence[UUID]
) -> list[DeliverableVersion]:
    if not node_ids:
        return []
    result = await db.execute(
        select(DeliverableVersion)
        .where(
            DeliverableVersion.organization_id == organization_id,
            DeliverableVersion.node_id.in_(node_ids),
        )
        .order_by(DeliverableVersion.created_at, DeliverableVersion.id)
    )
    return list(result.scalars().all())


async def decisions(
    db: AsyncSession, *, organization_id: UUID, deliverable_ids: Sequence[UUID]
) -> list[ReviewDecision]:
    if not deliverable_ids:
        return []
    result = await db.execute(
        select(ReviewDecision).where(
            ReviewDecision.organization_id == organization_id,
            ReviewDecision.deliverable_id.in_(deliverable_ids),
        )
    )
    return list(result.scalars().all())


async def create_deliverable(
    db: AsyncSession,
    *,
    organization_id: UUID,
    node: FlowNode,
    kind: str,
    version: str,
    reference_url: str | None,
    external_task_id: str | None,
    input_versions: dict[str, str],
    created_by_user_id: UUID,
    source_message_id: UUID | None,
    summary: str | None,
    source: str | None = None,
) -> DeliverableVersion:
    row = DeliverableVersion(
        organization_id=organization_id,
        node_id=node.id,
        kind=kind,
        version=version,
        source=source or ("discussion" if source_message_id else "manual"),
        source_message_id=source_message_id,
        summary=summary,
        reference_url=reference_url,
        external_task_id=external_task_id,
        input_versions=input_versions,
        created_by_user_id=created_by_user_id,
    )
    db.add(row)
    node.revision += 1
    await db.flush()
    await db.refresh(row)
    return row


async def bind_discussion(db: AsyncSession, *, node: FlowNode, conversation_id: UUID) -> None:
    node.conversation_id = conversation_id
    await db.flush()


async def append_execution(db: AsyncSession, *, node: FlowNode, receipt: dict[str, object]) -> None:
    await db.refresh(node, attribute_names=["executions"], with_for_update=True)
    node.executions = [*node.executions, receipt]
    await db.flush()


async def create_decision(
    db: AsyncSession,
    *,
    organization_id: UUID,
    node: FlowNode,
    deliverable_id: UUID,
    dimension: str,
    verdict: str,
    note: str,
    reviewer_user_id: UUID,
) -> ReviewDecision:
    row = ReviewDecision(
        organization_id=organization_id,
        deliverable_id=deliverable_id,
        dimension=dimension,
        verdict=verdict,
        note=note,
        reviewer_user_id=reviewer_user_id,
    )
    db.add(row)
    node.revision += 1
    await db.flush()
    await db.refresh(row)
    return row
