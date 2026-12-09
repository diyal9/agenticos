"""Group existing resources without changing their permissions, versions or schedules."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequestError, NotFoundError
from app.core.permissions import AuthContext, Perm
from app.db.models.agent import Agent
from app.db.models.artifact import Artifact
from app.db.models.project_resource import ProjectResourceKind
from app.db.models.workflow import Workflow, WorkflowStatus
from app.db.models.workflow_run import WorkflowRunStatus
from app.repositories import agent as agent_repo
from app.repositories import project_resource as resource_repo
from app.repositories import workflow as workflow_repo
from app.repositories import workflow_run as run_repo
from app.schemas.project_resource import (
    ProjectAccessReadiness,
    ProjectMemberReadiness,
    ProjectResourceList,
    ProjectResourceRead,
    ProjectResourceReadiness,
    ProjectResourceReadinessList,
    ProjectResourceRef,
    WorkflowLaunchCatalog,
    WorkflowProjectLink,
)
from app.schemas.workflow import WorkflowLastRun
from app.services.access import (
    AGENT,
    ARTIFACT,
    PROJECT,
    TABLE,
    WORKFLOW,
    OwnedResource,
    ResourceType,
    accessible_ids,
    member_context,
    resolve_access,
)
from app.services.project import ProjectService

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

    async def workflow_launch_catalog(self, ctx: AuthContext) -> WorkflowLaunchCatalog:
        from app.services.workflow_execution.facade import workflow_task_reader

        rows = await resource_repo.workflow_project_links(
            self.db, organization_id=ctx.organization_id
        )
        projects = await accessible_ids(
            self.db,
            ctx,
            (project for project, _, _ in rows),
            Perm.PROJECTS_VIEW,
            resource_type=PROJECT,
        )
        workflows = await accessible_ids(
            self.db,
            ctx,
            (workflow for _, workflow, _ in rows),
            Perm.WORKFLOWS_VIEW,
            resource_type=WORKFLOW,
        )
        visible = [
            (project, workflow, entrypoint)
            for project, workflow, entrypoint in rows
            if project.id in projects and workflow.id in workflows
        ]
        usable = await accessible_ids(
            self.db,
            ctx,
            (project for project, _, _ in visible),
            Perm.PROJECTS_USE,
            resource_type=PROJECT,
        )
        runnable = await accessible_ids(
            self.db,
            ctx,
            (workflow for _, workflow, _ in visible),
            Perm.WORKFLOWS_RUN,
            resource_type=WORKFLOW,
        )
        recent = await run_repo.launch_activity(
            self.db,
            organization_id=ctx.organization_id,
            bindings=[(workflow.id, project.id) for project, workflow, _ in visible],
            task_reader=await workflow_task_reader(self.db, ctx),
            public_only=ctx.api_key_id is not None,
        )
        activity = {
            (
                run.workflow_id,
                run.project_id,
                WorkflowRunStatus(run.status).is_terminal,
            ): WorkflowLastRun.model_validate(run)
            for run in recent
        }
        return WorkflowLaunchCatalog(
            bindings=[
                WorkflowProjectLink(
                    workflow_id=workflow.id,
                    project_id=project.id,
                    project_name=project.name,
                    is_entrypoint=entrypoint,
                    can_start=project.id in usable and workflow.id in runnable,
                    active_run=activity.get((workflow.id, project.id, False)),
                    latest_result=activity.get((workflow.id, project.id, True)),
                    unscoped_active_run=activity.get((workflow.id, None, False)),
                    unscoped_result=activity.get((workflow.id, None, True)),
                )
                for project, workflow, entrypoint in visible
            ]
        )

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
