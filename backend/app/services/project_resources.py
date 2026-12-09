"""Group existing resources without changing their permissions, versions or schedules."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequestError, NotFoundError
from app.core.permissions import AuthContext, Perm
from app.db.models.agent import Agent
from app.db.models.artifact import Artifact
from app.db.models.project_resource import ProjectResourceKind
from app.db.models.workflow import Workflow, WorkflowStatus
from app.repositories import agent as agent_repo
from app.repositories import project_resource as resource_repo
from app.repositories import workflow as workflow_repo
from app.repositories import workflow_run as workflow_run_repo
from app.schemas.project_resource import (
    ProjectAccessReadiness,
    ProjectMemberReadiness,
    ProjectResourceList,
    ProjectResourceRead,
    ProjectResourceReadiness,
    ProjectResourceReadinessList,
    ProjectResourceRef,
    ProjectWorkflowRead,
    ProjectWorkflowRunRead,
    ProjectWorkflowStart,
)
from app.schemas.workflow_run import WorkflowRunRead
from app.services.access import (
    AGENT,
    ARTIFACT,
    PROJECT,
    TABLE,
    WORKFLOW,
    OwnedResource,
    ResourceType,
    accessible_ids,
    can_read_workflow_task,
    member_context,
    resolve_access,
)
from app.services.project import ProjectService
from app.services.workflow_execution import WorkflowExecutionService
from app.workflows.graph.model import WorkflowGraph
from app.workflows.nodes.core_input._handler import TriggerInputConfig
from app.workflows.triggers import MANUAL, entry_nodes

ACCESS: dict[ProjectResourceKind, ResourceType] = {
    ProjectResourceKind.AGENT: AGENT,
    ProjectResourceKind.WORKFLOW: WORKFLOW,
    ProjectResourceKind.APP: ARTIFACT,
    ProjectResourceKind.TABLE: TABLE,
}


class ProjectResourceService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.projects = ProjectService(db)

    async def project_workflow(
        self, ctx: AuthContext, project_id: UUID
    ) -> ProjectWorkflowRead | None:
        """Read the runnable linked entrypoint and this project's native run chain."""
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_USE)
        workflow = await self._entrypoint(ctx, project_id, perm=Perm.WORKFLOWS_VIEW)
        if workflow is None:
            return None
        roots, runs, _ = await workflow_run_repo.list_project_entrypoint_runs(
            self.db,
            organization_id=ctx.organization_id,
            project_id=project_id,
            workflow_id=workflow.id,
        )
        workflows = (
            await workflow_run_repo.workflows_for_runs(
                self.db,
                run_ids={run.id for run in runs},
                organization_id=ctx.organization_id,
                public_only=ctx.api_key_id is not None,
            )
            if runs
            else {}
        )
        visible_ids = (
            await accessible_ids(
                self.db, ctx, workflows.values(), Perm.WORKFLOWS_VIEW, resource_type=WORKFLOW
            )
            if workflows
            else set()
        )
        visible_runs = [
            run
            for run in runs
            if (owner := workflows.get(run.id)) is not None
            and owner.id in visible_ids
            and await can_read_workflow_task(self.db, ctx, run)
        ]
        # A visible child cannot reveal the ID or existence of an unreadable
        # caller through root_run_id/causation_run_id.
        visible_run_ids = {run.id for run in visible_runs}
        while True:
            closed = {
                run.id
                for run in visible_runs
                if run.root_run_id in visible_run_ids
                and (run.causation_run_id is None or run.causation_run_id in visible_run_ids)
            }
            if closed == visible_run_ids:
                break
            visible_run_ids = closed
        visible_runs = [run for run in visible_runs if run.id in visible_run_ids]
        return ProjectWorkflowRead(
            id=workflow.id,
            name=workflow.name,
            run_ids=[run.id for run in roots if run.id in visible_run_ids],
            runs=[
                ProjectWorkflowRunRead.model_validate(run).model_copy(
                    update={
                        "retry_of_run_id": (
                            run.retry_of_run_id
                            if getattr(run, "retry_of_run_id", None) in visible_run_ids
                            else None
                        )
                    }
                )
                for run in visible_runs[:500]
            ],
            truncated=len(visible_runs) > 500,
        )

    async def start_project_workflow(
        self, ctx: AuthContext, project_id: UUID, data: ProjectWorkflowStart
    ) -> WorkflowRunRead:
        """Run only this project's published manual entrypoint under its own authority."""
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_USE)
        workflow = await self._entrypoint(ctx, project_id, perm=Perm.WORKFLOWS_RUN)
        if workflow is None:
            raise NotFoundError(
                message="Project workflow not found", details={"project_id": project_id}
            )
        version = await workflow_repo.get_version(
            self.db, workflow.current_version_id, organization_id=ctx.organization_id
        )
        if version is None:
            raise NotFoundError(message="Project workflow version not found")
        graph = WorkflowGraph.model_validate(version.graph)
        manual = next(
            (node for node in entry_nodes(graph) if node.definition_id == "trigger.manual"),
            None,
        )
        if manual is None:
            raise BadRequestError(message="Project workflow has no manual entry")
        run_input = self._project_start_input(
            TriggerInputConfig.model_validate(manual.config), project_id, data
        )
        return await WorkflowExecutionService(self.db).start(
            ctx,
            workflow.id,
            run_input=run_input,
            project_id=project_id,
            entry_node_id=manual.id,
        )

    @staticmethod
    def _project_start_input(
        config: TriggerInputConfig, project_id: UUID, data: ProjectWorkflowStart
    ) -> dict[str, str]:
        """Fit the project form to declared manual fields; keep project authority in run metadata."""
        values = {"project_id": str(project_id), "brief": data.brief, "reference": data.reference}
        if config.fields:
            fields = {field.name: field for field in config.fields}
            required = {name for name, field in fields.items() if field.required}
            text = {name for name, field in fields.items() if field.type == "text"}
        elif config.input_schema is not None:
            schema = config.input_schema
            properties = schema.get("properties", {})
            fields = {name: value for name, value in properties.items() if isinstance(value, dict)}
            required = set(schema.get("required", []))
            # A property without `type` accepts a string; the native schema
            # validator still checks its other constraints before admission.
            text = {name for name, value in fields.items() if value.get("type") in (None, "string")}
        else:
            return values
        result = {name: value for name, value in values.items() if name in fields and name in text}
        missing = required - result.keys()
        if len(missing) == 1 and len(text - result.keys()) == 1:
            result[missing.pop()] = data.brief
        elif missing:
            raise BadRequestError(
                message="Project workflow requires inputs this form cannot supply",
                details={"fields": sorted(missing)},
            )
        return result

    async def _entrypoint(
        self, ctx: AuthContext, project_id: UUID, *, perm: Perm
    ) -> Workflow | None:
        linked = await resource_repo.list_resources(
            self.db,
            organization_id=ctx.organization_id,
            project_id=project_id,
            kind=ProjectResourceKind.WORKFLOW,
        )
        workflow = next(
            (row for link, row in linked if link.is_entrypoint and isinstance(row, Workflow)),
            None,
        )
        if (
            workflow is None
            or workflow.status != WorkflowStatus.PUBLISHED.value
            or workflow.current_version_id is None
            or MANUAL not in (workflow.live_triggers or [workflow.live_trigger])
            or not await resolve_access(self.db, ctx, workflow, perm, resource_type=WORKFLOW)
        ):
            return None
        return workflow

    async def readiness(
        self, ctx: AuthContext, project_id: UUID, *, user_ids: list[UUID]
    ) -> ProjectResourceReadinessList:
        """Report live project and selected resource access for named organization members.

        An editor may inspect another member; a viewer may inspect only themselves.
        Hidden resources never reveal their identifier through this response.
        """
        project = await self.projects.get(ctx, project_id)
        targets = list(dict.fromkeys(user_ids or ([ctx.user_id] if ctx.user_id else [])))
        if not targets or len(targets) > 50:
            raise BadRequestError(message="Choose between 1 and 50 members")
        if any(user_id != ctx.user_id for user_id in targets):
            await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_EDIT)

        agent = (
            await agent_repo.get(
                self.db, project.default_agent_id, organization_id=ctx.organization_id
            )
            if project.default_agent_id is not None
            else None
        )
        linked_workflows = await resource_repo.list_resources(
            self.db,
            organization_id=ctx.organization_id,
            project_id=project_id,
            kind=ProjectResourceKind.WORKFLOW,
        )
        workflow = next(
            (
                row
                for link, row in linked_workflows
                if link.is_entrypoint and isinstance(row, Workflow)
            ),
            None,
        )
        agent_answering = agent is not None and agent.id in await self.projects.answering_agent_ids(
            [agent]
        )
        workflow_answering = False
        if (
            workflow is not None
            and workflow.status == WorkflowStatus.PUBLISHED.value
            and workflow.current_version_id is not None
        ):
            version = await workflow_repo.get_version(
                self.db, workflow.current_version_id, organization_id=ctx.organization_id
            )
            workflow_answering = version is not None and version.workflow_id == workflow.id
        items: list[ProjectMemberReadiness] = []
        for user_id in targets:
            target = await member_context(
                self.db, organization_id=ctx.organization_id, user_id=user_id
            )
            if target is None:
                raise NotFoundError(message="Member not found", details={"user_id": user_id})
            project_view = await resolve_access(
                self.db, target, project, Perm.PROJECTS_VIEW, resource_type=PROJECT
            )
            project_use = await resolve_access(
                self.db, target, project, Perm.PROJECTS_USE, resource_type=PROJECT
            )
            items.append(
                ProjectMemberReadiness(
                    user_id=user_id,
                    project=ProjectAccessReadiness(can_view=project_view, can_use=project_use),
                    default_agent=await self._resource_readiness(
                        ctx,
                        target,
                        agent,
                        AGENT,
                        Perm.AGENTS_CONFIGURATION,
                        Perm.AGENTS_RUN,
                        project_use=project_use,
                        configured=project.default_agent_id is not None,
                        operational=agent_answering,
                    ),
                    entrypoint_workflow=await self._resource_readiness(
                        ctx,
                        target,
                        workflow,
                        WORKFLOW,
                        Perm.WORKFLOWS_VIEW,
                        Perm.WORKFLOWS_RUN,
                        project_use=project_use,
                        configured=workflow is not None,
                        operational=workflow_answering,
                    ),
                )
            )
        return ProjectResourceReadinessList(items=items)

    async def _resource_readiness(
        self,
        caller: AuthContext,
        target: AuthContext,
        resource: OwnedResource | None,
        resource_type: ResourceType,
        view_perm: Perm,
        use_perm: Perm,
        *,
        project_use: bool,
        configured: bool,
        operational: bool,
    ) -> ProjectResourceReadiness | None:
        if not configured:
            return None
        if resource is None or not await resolve_access(
            self.db, caller, resource, view_perm, resource_type=resource_type
        ):
            return ProjectResourceReadiness(
                resource_id=None, can_view=False, can_use=False, status="unavailable"
            )
        can_view = await resolve_access(
            self.db, target, resource, view_perm, resource_type=resource_type
        )
        granted_use = await resolve_access(
            self.db, target, resource, use_perm, resource_type=resource_type
        )
        can_use = granted_use and operational
        status = (
            "unavailable"
            if not operational
            else "missing_project_use"
            if not project_use
            else "ready"
            if can_use
            else "missing_resource_view"
            if not can_view
            else "missing_resource_use"
        )
        return ProjectResourceReadiness(
            resource_id=resource.id, can_view=can_view, can_use=can_use, status=status
        )

    async def member_ids(
        self, ctx: AuthContext, project_id: UUID, kind: ProjectResourceKind
    ) -> list[UUID]:
        await self.projects.get(ctx, project_id)
        return await resource_repo.member_ids(
            self.db, organization_id=ctx.organization_id, project_id=project_id, kind=kind
        )

    async def list_resources(
        self, ctx: AuthContext, project_id: UUID, *, search: str = ""
    ) -> ProjectResourceList:
        await self.projects.get(ctx, project_id)
        items: list[ProjectResourceRead] = []
        for kind, access in ACCESS.items():
            rows = await resource_repo.list_resources(
                self.db, organization_id=ctx.organization_id, project_id=project_id, kind=kind
            )
            visible = await accessible_ids(
                self.db, ctx, [resource for _, resource in rows], access.view, resource_type=access
            )
            for link, resource in rows:
                if resource.id not in visible:
                    continue
                name = resource.title if isinstance(resource, Artifact) else resource.name
                description = None if isinstance(resource, Artifact) else resource.description
                if (
                    search
                    and search.casefold()
                    not in f"{name} {resource.name} {description or ''}".casefold()
                ):
                    continue
                items.append(
                    ProjectResourceRead(
                        kind=kind,
                        resource_id=resource.id,
                        name=name,
                        description=description,
                        is_entrypoint=link.is_entrypoint,
                        slug=resource.slug if isinstance(resource, Agent) else None,
                        has_avatar=resource.has_avatar if isinstance(resource, Agent) else False,
                        avatar_color=resource.avatar_color if isinstance(resource, Agent) else None,
                    )
                )
        return ProjectResourceList(items=items, total=len(items))

    async def add(
        self, ctx: AuthContext, project_id: UUID, resources: list[ProjectResourceRef]
    ) -> ProjectResourceList:
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_EDIT)
        for ref in resources:
            resource = await resource_repo.get_resource(
                self.db,
                kind=ref.kind,
                resource_id=ref.resource_id,
                organization_id=ctx.organization_id,
            )
            access = ACCESS[ref.kind]
            if resource is None or not await resolve_access(
                self.db, ctx, resource, access.view, resource_type=access
            ):
                raise NotFoundError(
                    message="Resource not found", details={"resource_id": ref.resource_id}
                )
        for ref in resources:
            await resource_repo.add(
                self.db, project_id=project_id, kind=ref.kind, resource_id=ref.resource_id
            )
        return await self.list_resources(ctx, project_id)

    async def remove(self, ctx: AuthContext, project_id: UUID, ref: ProjectResourceRef) -> None:
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_EDIT)
        await resource_repo.remove(
            self.db, project_id=project_id, kind=ref.kind, resource_id=ref.resource_id
        )

    async def set_entrypoint(
        self, ctx: AuthContext, project_id: UUID, workflow_id: UUID | None
    ) -> ProjectResourceList:
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_EDIT)
        if workflow_id is not None:
            visible = await self.list_resources(ctx, project_id)
            if not any(
                item.kind is ProjectResourceKind.WORKFLOW and item.resource_id == workflow_id
                for item in visible.items
            ):
                raise BadRequestError(
                    message="Choose a workflow already linked to this project", details={}
                )
        await resource_repo.set_entrypoint(self.db, project_id=project_id, workflow_id=workflow_id)
        return await self.list_resources(ctx, project_id)
