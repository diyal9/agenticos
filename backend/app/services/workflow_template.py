"""Maintain team templates without widening the source workflow's grants.

Only published source versions become portable snapshots. Resource references and
pinned data are omitted by the existing portability contract; an instance is an
independent, unpublished draft whose unresolved configuration is returned explicitly.
"""

from uuid import UUID

from pydantic import JsonValue, TypeAdapter
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit
from app.core.exceptions import ConflictError, NotFoundError
from app.core.permissions import AuthContext, Perm
from app.db.models.resource_grant import Visibility
from app.db.models.workflow import Workflow
from app.db.models.workflow_template import WorkflowTemplate
from app.repositories import workflow as workflow_repo
from app.repositories import workflow_template as template_repo
from app.schemas.workflow import WorkflowSettings
from app.schemas.workflow_portable import UnresolvedResource, WorkflowExport, WorkflowImported
from app.schemas.workflow_template import (
    WorkflowTemplateCreate,
    WorkflowTemplateInstantiate,
    WorkflowTemplateList,
    WorkflowTemplateRead,
    WorkflowTemplateUpdate,
    WorkflowTemplateVersionCreate,
    WorkflowTemplateVersionRead,
)
from app.services.access import WORKFLOW, accessible_ids, resolve_access
from app.services.workflow_portable import WorkflowPortableService
from app.workflows.graph.model import WorkflowGraph
from app.workflows.graph.portable import portable

_DOCUMENT = TypeAdapter(dict[str, JsonValue])


class WorkflowTemplateService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def _audit(self, ctx: AuthContext, template: WorkflowTemplate, action: str) -> None:
        await record_audit(
            self.db,
            actor_user_id=ctx.subject_id,
            organization_id=ctx.organization_id,
            action=action,
            target_type="workflow_template",
            target_id=str(template.id),
            details={
                "source_workflow_id": str(template.source_workflow_id),
                "version": template.current_version,
            },
        )

    async def _source(self, ctx: AuthContext, workflow_id: UUID, *, edit: bool = False) -> Workflow:
        workflow = await (
            workflow_repo.get_for_update(self.db, workflow_id, organization_id=ctx.organization_id)
            if edit
            else workflow_repo.get(self.db, workflow_id, organization_id=ctx.organization_id)
        )
        if workflow is None or not await resolve_access(
            self.db,
            ctx,
            workflow,
            Perm.WORKFLOWS_EDIT if edit else Perm.WORKFLOWS_VIEW,
            resource_type=WORKFLOW,
        ):
            raise NotFoundError(message="Workflow not found", details={"workflow_id": workflow_id})
        return workflow

    async def _load(
        self, ctx: AuthContext, template_id: UUID, *, edit: bool = False
    ) -> tuple[WorkflowTemplate, Workflow]:
        # Lock the source before the template, matching source deletion's order.
        template = await template_repo.get(
            self.db, template_id, organization_id=ctx.organization_id
        )
        if template is None:
            raise NotFoundError(
                message="Workflow template not found", details={"template_id": template_id}
            )
        try:
            workflow = await self._source(ctx, template.source_workflow_id, edit=edit)
        except NotFoundError:
            # The source id came from a private row, not from the caller's request.
            raise NotFoundError(
                message="Workflow template not found", details={"template_id": template_id}
            ) from None
        if edit:
            template = await template_repo.get(
                self.db, template_id, organization_id=ctx.organization_id, lock=True
            )
            assert template is not None
        return template, workflow

    async def _read(
        self, ctx: AuthContext, template: WorkflowTemplate, workflow: Workflow
    ) -> WorkflowTemplateRead:
        versions = await template_repo.versions(
            self.db, organization_id=ctx.organization_id, template_id=template.id
        )
        return WorkflowTemplateRead(
            id=template.id,
            name=template.name,
            description=template.description,
            source_workflow_id=template.source_workflow_id,
            current_version=template.current_version,
            archived=template.archived,
            can_edit=await resolve_access(
                self.db, ctx, workflow, Perm.WORKFLOWS_EDIT, resource_type=WORKFLOW
            ),
            versions=[WorkflowTemplateVersionRead.model_validate(row) for row in versions],
        )

    async def list(
        self, ctx: AuthContext, *, include_archived: bool = False
    ) -> WorkflowTemplateList:
        ids = await template_repo.source_ids(self.db, organization_id=ctx.organization_id)
        workflows = await workflow_repo.get_by_ids(
            self.db, ids, organization_id=ctx.organization_id
        )
        allowed = await accessible_ids(
            self.db, ctx, workflows, Perm.WORKFLOWS_VIEW, resource_type=WORKFLOW
        )
        rows = await template_repo.list_for_workflows(
            self.db,
            organization_id=ctx.organization_id,
            workflow_ids=list(allowed),
            include_archived=include_archived,
        )
        sources = {row.id: row for row in workflows}
        items = [await self._read(ctx, row, sources[row.source_workflow_id]) for row in rows]
        return WorkflowTemplateList(items=items, total=len(items))

    async def _snapshot(
        self,
        ctx: AuthContext,
        workflow: Workflow,
        template: WorkflowTemplate,
        *,
        version: int,
        note: str | None,
    ) -> None:
        source = (
            None
            if workflow.current_version_id is None
            else await workflow_repo.get_version(
                self.db,
                workflow.current_version_id,
                organization_id=ctx.organization_id,
            )
        )
        if source is None or source.workflow_id != workflow.id:
            raise ConflictError(
                message="Publish the source workflow before saving a template",
                details={"workflow_id": workflow.id},
            )
        graph, unresolved = portable(WorkflowGraph.model_validate(source.graph))
        settings = WorkflowSettings.model_validate(
            {
                key: value
                for key, value in workflow.settings.items()
                if key not in {"error_workflow_id", "error_workflow_run_as"}
            }
        )
        if source.budget_limit is not None:
            published_budget = float(source.budget_limit)
            settings = settings.model_copy(
                update={
                    "run_budget_usd": min(settings.run_budget_usd, published_budget)
                    if settings.run_budget_usd is not None
                    else published_budget
                }
            )
        document = WorkflowExport(
            name=template.name,
            description=template.description,
            tags=workflow.tags,
            settings=settings,
            graph=graph.model_dump(mode="json"),
            unresolved=[
                UnresolvedResource(
                    node_id=item.node_id, step=item.step, field=item.field, kind=item.kind
                )
                for item in unresolved
            ],
        )
        await template_repo.append_version(
            self.db,
            template=template,
            version=version,
            source_version_id=source.id,
            note=note,
            document=_DOCUMENT.validate_python(document.model_dump(mode="json")),
        )

    async def create(self, ctx: AuthContext, data: WorkflowTemplateCreate) -> WorkflowTemplateRead:
        workflow = await self._source(ctx, data.workflow_id, edit=True)
        if workflow.current_version_id is None:
            raise ConflictError(
                message="Publish the source workflow before saving a template",
                details={"workflow_id": workflow.id},
            )
        row = await template_repo.create(
            self.db,
            organization_id=ctx.organization_id,
            source_workflow_id=workflow.id,
            name=data.name,
            description=data.description,
        )
        await self._snapshot(ctx, workflow, row, version=1, note=data.note)
        await self._audit(ctx, row, "workflow_template.created")
        return await self._read(ctx, row, workflow)

    async def append_version(
        self, ctx: AuthContext, template_id: UUID, data: WorkflowTemplateVersionCreate
    ) -> WorkflowTemplateRead:
        row, workflow = await self._load(ctx, template_id, edit=True)
        if row.archived or row.current_version != data.expected_version:
            raise ConflictError(
                message="Read the active template again before updating it",
                details={"template_id": row.id, "current_version": row.current_version},
            )
        previous = await template_repo.versions(
            self.db, organization_id=ctx.organization_id, template_id=row.id
        )
        if previous[0].source_version_id == workflow.current_version_id:
            raise ConflictError(
                message="Publish a new source version before updating this template",
                details={"template_id": row.id},
            )
        await self._snapshot(ctx, workflow, row, version=row.current_version + 1, note=data.note)
        await self._audit(ctx, row, "workflow_template.version_created")
        return await self._read(ctx, row, workflow)

    async def update(
        self, ctx: AuthContext, template_id: UUID, data: WorkflowTemplateUpdate
    ) -> WorkflowTemplateRead:
        row, workflow = await self._load(ctx, template_id, edit=True)
        await template_repo.set_archived(self.db, template=row, archived=data.archived)
        await self._audit(
            ctx,
            row,
            "workflow_template.archived" if data.archived else "workflow_template.restored",
        )
        return await self._read(ctx, row, workflow)

    async def instantiate(
        self, ctx: AuthContext, template_id: UUID, data: WorkflowTemplateInstantiate
    ) -> WorkflowImported:
        row, _ = await self._load(ctx, template_id)
        if row.archived:
            raise ConflictError(
                message="Restore this template before creating a draft",
                details={"template_id": row.id},
            )
        versions = await template_repo.versions(
            self.db, organization_id=ctx.organization_id, template_id=row.id
        )
        selected = next((version for version in versions if version.version == data.version), None)
        if selected is None:
            raise NotFoundError(
                message="Workflow template version not found",
                details={"template_id": row.id, "version": data.version},
            )
        document = WorkflowExport.model_validate(selected.document).model_copy(
            update={"name": data.name}
        )
        return await WorkflowPortableService(self.db).import_(
            ctx, document, visibility=Visibility.PRIVATE
        )
