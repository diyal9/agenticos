"""Team templates preserve published definitions and the source's authority."""

from dataclasses import replace
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.core.permissions import AuthContext
from app.db.models.organization import Organization, OrganizationMember
from app.db.models.resource_grant import ResourceGrant
from app.db.models.workflow import Workflow
from app.repositories import workflow as workflow_repo
from app.repositories import workflow_template as template_repo
from app.schemas.workflow import WorkflowCreate, WorkflowDraftUpdate
from app.schemas.workflow_template import (
    WorkflowTemplateCreate,
    WorkflowTemplateInstantiate,
    WorkflowTemplateUpdate,
    WorkflowTemplateVersionCreate,
)
from app.services.workflow_registry import WorkflowInUseError, WorkflowRegistryService
from app.services.workflow_template import WorkflowTemplateService
from app.workflows.graph.model import Edge, NodeInstance, NodePosition, WorkflowGraph
from tests.integration.workflow_run_support import seed_member

pytestmark = pytest.mark.anyio


async def _ctx(db: AsyncSession, role: str = "owner") -> AuthContext:
    user, org = await seed_member(db, role=role)
    return AuthContext(user_id=user.id, organization_id=org.id, role=role)


def _graph(secret: UUID, label: str) -> WorkflowGraph:
    trigger = NodeInstance(
        id=uuid4(),
        definition_id="trigger.manual",
        definition_version=1,
        layout=NodePosition(x=0, y=0),
    )
    call = NodeInstance(
        id=uuid4(),
        definition_id="http.request",
        definition_version=1,
        label=label,
        config={"url": "https://example.com", "auth": {"kind": "bearer", "secret_id": str(secret)}},
        layout=NodePosition(x=300, y=0),
        pinned_output={"out": {"private": "sample"}},
    )
    edge = Edge(
        id=uuid4(),
        source_node_id=trigger.id,
        source_port="out",
        target_node_id=call.id,
        target_port="in",
    )
    return WorkflowGraph(entry_node_id=trigger.id, nodes=(trigger, call), edges=(edge,))


async def _publish(
    db: AsyncSession,
    ctx: AuthContext,
    workflow: Workflow,
    graph: WorkflowGraph,
    number: int,
    budget_limit: Decimal | None = None,
) -> UUID:
    version = await workflow_repo.create_version(
        db,
        organization_id=ctx.organization_id,
        workflow_id=workflow.id,
        version=number,
        graph=graph.model_dump(mode="json"),
        note=None,
        published_by_user_id=ctx.user_id,
        budget_limit=budget_limit,
    )
    await workflow_repo.update(
        db, workflow=workflow, update_data={"current_version_id": version.id, "status": "published"}
    )
    return version.id


async def _source(db: AsyncSession, ctx: AuthContext) -> Workflow:
    created = await WorkflowRegistryService(db).create(ctx, WorkflowCreate(name="Source"))
    source = await workflow_repo.get(db, created.id, organization_id=ctx.organization_id)
    assert source is not None
    return source


@pytest.mark.security
async def test_versions_are_frozen_and_instances_keep_the_published_budget_and_safety_settings(
    db: AsyncSession,
) -> None:
    ctx = await _ctx(db)
    source = await _source(db, ctx)
    secret = uuid4()
    published_v1 = await _publish(db, ctx, source, _graph(secret, "Published one"), 1, Decimal("1"))
    source.settings = {
        "run_budget_usd": 2,
        "monthly_budget_usd": 20,
        "default_deadline_seconds": 120,
        "max_concurrent_runs": 3,
        "error_workflow_id": str(uuid4()),
        "error_workflow_run_as": str(ctx.user_id),
    }
    await db.flush()
    # A newer draft must never silently become the template.
    await WorkflowRegistryService(db).update_draft(
        ctx,
        source.id,
        WorkflowDraftUpdate(
            graph=_graph(uuid4(), "Unpublished edit").model_dump(mode="json"), expected_revision=0
        ),
    )
    service = WorkflowTemplateService(db)
    template = await service.create(
        ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Team starter")
    )
    assert template.current_version == 1 and template.versions[0].source_version_id == published_v1
    stored = (
        await template_repo.versions(
            db, organization_id=ctx.organization_id, template_id=template.id
        )
    )[0]
    assert str(secret) not in str(stored.document)
    assert "sample" not in str(stored.document)
    assert "Published one" in str(stored.document) and "Unpublished edit" not in str(
        stored.document
    )
    assert "WorkflowTemplateVersion" in repr(stored)
    instance = await service.instantiate(
        ctx, template.id, WorkflowTemplateInstantiate(version=1, name="Project one")
    )
    assert instance.workflow.status == "draft" and instance.workflow.current_version_id is None
    assert instance.workflow.visibility == "private"
    assert len(instance.unresolved) == 1 and instance.unresolved[0].field == "auth.secret_id"
    first = await WorkflowRegistryService(db).get(ctx, instance.workflow.id)
    assert first.draft_graph is not None
    first_graph = first.draft_graph.model_dump(mode="json")
    assert first.settings.run_budget_usd == 1
    assert first.settings.monthly_budget_usd == 20
    assert first.settings.default_deadline_seconds == 120
    assert first.settings.max_concurrent_runs == 3
    assert first.settings.error_workflow_id is None and first.settings.error_workflow_run_as is None
    source.settings = {"run_budget_usd": 10, "default_deadline_seconds": 600}
    await db.flush()
    await _publish(db, ctx, source, _graph(uuid4(), "Published two"), 2)
    updated = await service.append_version(
        ctx, template.id, WorkflowTemplateVersionCreate(expected_version=1, note="Second")
    )
    assert updated.current_version == 2 and [row.version for row in updated.versions] == [2, 1]
    old_again = await service.instantiate(
        ctx, template.id, WorkflowTemplateInstantiate(version=1, name="Project two")
    )
    old_detail = await WorkflowRegistryService(db).get(ctx, old_again.workflow.id)
    assert old_detail.draft_graph is not None
    assert old_detail.draft_graph.model_dump(mode="json") == first_graph
    assert old_detail.settings == first.settings
    assert (
        await WorkflowRegistryService(db).get(ctx, instance.workflow.id)
    ).draft_graph.model_dump(mode="json") == first_graph
    assert "WorkflowTemplate" in repr(
        await template_repo.get(db, template.id, organization_id=ctx.organization_id)
    )
    assert (
        await template_repo.count_for_workflow(
            db, organization_id=ctx.organization_id, workflow_id=source.id
        )
        == 1
    )


@pytest.mark.security
async def test_a_published_budget_becomes_an_instance_cap_when_the_source_has_no_settings(
    db: AsyncSession,
) -> None:
    ctx = await _ctx(db)
    source = await _source(db, ctx)
    await _publish(db, ctx, source, _graph(uuid4(), "Original"), 1, Decimal("0.5"))
    service = WorkflowTemplateService(db)
    template = await service.create(
        ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Capped")
    )
    instance = await service.instantiate(
        ctx, template.id, WorkflowTemplateInstantiate(version=1, name="Capped instance")
    )
    assert (
        await WorkflowRegistryService(db).get(ctx, instance.workflow.id)
    ).settings.run_budget_usd == 0.5


async def test_a_dangling_publication_is_refused_instead_of_saving_an_empty_template(
    db: AsyncSession,
) -> None:
    ctx = await _ctx(db)
    source = await _source(db, ctx)
    source.current_version_id = uuid4()
    await db.flush()
    with pytest.raises(ConflictError, match="Publish"):
        async with db.begin_nested():
            await WorkflowTemplateService(db).create(
                ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Refused")
            )
    assert (
        await template_repo.count_for_workflow(
            db, organization_id=ctx.organization_id, workflow_id=source.id
        )
        == 0
    )


async def test_archive_hides_templates_and_refuses_new_instances_without_erasing_versions(
    db: AsyncSession,
) -> None:
    ctx = await _ctx(db)
    source = await _source(db, ctx)
    await _publish(db, ctx, source, _graph(uuid4(), "Original"), 1)
    service = WorkflowTemplateService(db)
    template = await service.create(
        ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Starter")
    )
    assert (await service.list(ctx)).total == 1
    await service.update(ctx, template.id, WorkflowTemplateUpdate(archived=True))
    assert (await service.list(ctx)).total == 0
    assert (await service.list(ctx, include_archived=True)).items[0].versions[0].version == 1
    with pytest.raises(ConflictError, match="Restore"):
        await service.instantiate(
            ctx, template.id, WorkflowTemplateInstantiate(version=1, name="Refused")
        )
    with pytest.raises(ConflictError, match="active template"):
        await service.append_version(
            ctx, template.id, WorkflowTemplateVersionCreate(expected_version=1)
        )
    await service.update(ctx, template.id, WorkflowTemplateUpdate(archived=False))
    assert (await service.list(ctx)).items[0].can_edit
    with pytest.raises(WorkflowInUseError, match="template"):
        await WorkflowRegistryService(db).delete(ctx, source.id)


async def test_missing_publication_duplicate_and_stale_updates_do_not_append_versions(
    db: AsyncSession,
) -> None:
    ctx = await _ctx(db)
    source = await _source(db, ctx)
    service = WorkflowTemplateService(db)
    with pytest.raises(ConflictError, match="Publish"):
        await service.create(ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Refused"))
    await _publish(db, ctx, source, _graph(uuid4(), "Original"), 1)
    template = await service.create(
        ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Starter")
    )
    with pytest.raises(ConflictError, match="new source version"):
        await service.append_version(
            ctx, template.id, WorkflowTemplateVersionCreate(expected_version=1)
        )
    with pytest.raises(ConflictError, match="active template"):
        await service.append_version(
            ctx, template.id, WorkflowTemplateVersionCreate(expected_version=99)
        )
    with pytest.raises(NotFoundError, match="version"):
        await service.instantiate(
            ctx, template.id, WorkflowTemplateInstantiate(version=99, name="Refused")
        )
    assert (await service.list(ctx)).items[0].current_version == 1


@pytest.mark.security
async def test_another_organization_cannot_discover_read_mutate_or_instantiate_templates(
    db: AsyncSession,
) -> None:
    ctx, outsider = await _ctx(db), await _ctx(db)
    source = await _source(db, ctx)
    await _publish(db, ctx, source, _graph(uuid4(), "Original"), 1)
    service = WorkflowTemplateService(db)
    template = await service.create(
        ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Starter")
    )
    assert (await service.list(outsider, include_archived=True)).total == 0
    with pytest.raises(NotFoundError):
        await service.instantiate(
            outsider, template.id, WorkflowTemplateInstantiate(version=1, name="Refused")
        )
    with pytest.raises(NotFoundError):
        await service.update(outsider, template.id, WorkflowTemplateUpdate(archived=True))
    with pytest.raises(NotFoundError):
        await service.create(
            outsider, WorkflowTemplateCreate(workflow_id=source.id, name="Refused")
        )


@pytest.mark.security
async def test_database_rejects_a_template_with_a_cross_tenant_source(db: AsyncSession) -> None:
    ctx, outsider = await _ctx(db), await _ctx(db)
    source = await _source(db, ctx)
    with pytest.raises(IntegrityError):
        async with db.begin_nested():
            await template_repo.create(
                db,
                organization_id=outsider.organization_id,
                source_workflow_id=source.id,
                name="Refused",
                description=None,
            )
            await db.execute(text("SET CONSTRAINTS workflow_template_source_fkey IMMEDIATE"))


@pytest.mark.security
async def test_private_source_grants_control_template_visibility_and_maintenance(
    db: AsyncSession,
) -> None:
    ctx, other = await _ctx(db), await _ctx(db)
    source = await _source(db, ctx)
    source.visibility = "private"
    await db.flush()
    await _publish(db, ctx, source, _graph(uuid4(), "Private"), 1)
    service = WorkflowTemplateService(db)
    template = await service.create(
        ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Private starter")
    )
    viewer = replace(other, organization_id=ctx.organization_id, role="viewer")
    db.add(
        OrganizationMember(
            organization_id=ctx.organization_id, user_id=viewer.user_id, role="viewer"
        )
    )
    await db.flush()
    assert (await service.list(viewer)).total == 0
    with pytest.raises(NotFoundError) as hidden:
        await service.instantiate(
            viewer, template.id, WorkflowTemplateInstantiate(version=1, name="Refused")
        )
    assert hidden.value.details == {"template_id": template.id}
    grant = ResourceGrant(
        organization_id=ctx.organization_id,
        resource_type="workflow",
        resource_id=source.id,
        subject_user_id=viewer.user_id,
        level="read",
    )
    db.add(grant)
    await db.flush()
    assert not (await service.list(viewer)).items[0].can_edit
    with pytest.raises(NotFoundError):
        await service.update(viewer, template.id, WorkflowTemplateUpdate(archived=True))
    grant.level = "edit"
    await db.flush()
    assert (
        await service.update(viewer, template.id, WorkflowTemplateUpdate(archived=True))
    ).archived


async def test_deleting_an_organization_cascades_its_template_history_without_a_source_fk_deadlock(
    db: AsyncSession,
) -> None:
    ctx = await _ctx(db)
    source = await _source(db, ctx)
    await _publish(db, ctx, source, _graph(uuid4(), "Original"), 1)
    template = await WorkflowTemplateService(db).create(
        ctx, WorkflowTemplateCreate(workflow_id=source.id, name="Starter")
    )
    await db.execute(delete(Organization).where(Organization.id == ctx.organization_id))
    await db.execute(text("SET CONSTRAINTS workflow_template_source_fkey IMMEDIATE"))
    assert await template_repo.get(db, template.id, organization_id=ctx.organization_id) is None
