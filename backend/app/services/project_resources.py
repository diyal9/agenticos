"""Group existing resources without changing their permissions, versions or schedules."""

from datetime import UTC, datetime
from typing import Literal, cast
from uuid import UUID

from pydantic import JsonValue
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AuthorizationError, BadRequestError, NotFoundError
from app.core.permissions import AuthContext, Perm
from app.db.models.agent import Agent
from app.db.models.artifact import Artifact
from app.db.models.project_resource import ProjectResourceKind
from app.db.models.workflow import Workflow, WorkflowStatus
from app.db.models.workflow_run import WorkflowRun, WorkflowRunStatus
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
    ProjectWorkflowTask,
    ProjectWorkflowTaskList,
    ProjectWorkflowTaskRun,
    WorkflowLaunchCatalog,
    WorkflowProjectLink,
)
from app.schemas.workflow import WorkflowLastRun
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
from app.services.conversation import ConversationService
from app.services.project import ProjectService
from app.services.workflow_execution import WorkflowExecutionService
from app.workflows.graph.model import NodeInstance, WorkflowGraph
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

    async def project_workflow_runs(
        self,
        ctx: AuthContext,
        project_id: UUID,
        *,
        view: Literal["current", "history"] = "current",
        skip: int = 0,
        limit: int = 25,
    ) -> ProjectWorkflowTaskList:
        """Formal project runs, grouped by their native root without copying task state.

        Project view and each workflow's own visibility are required. A successful
        root remains current while a visible descendant is waiting or running.
        Draft tests and step probes never appear here. Source links are exposed
        only when the caller can open that conversation through its own service.
        """
        if ctx.user_id is None:
            raise NotFoundError(message="Project not found", details={"project_id": project_id})
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_VIEW)
        workflows = await workflow_run_repo.project_workflows(
            self.db, organization_id=ctx.organization_id, project_id=project_id
        )
        visible = await accessible_ids(
            self.db, ctx, workflows, Perm.WORKFLOWS_VIEW, resource_type=WORKFLOW
        )
        candidates = (
            await workflow_run_repo.project_action_candidates(
                self.db,
                organization_id=ctx.organization_id,
                project_id=project_id,
                visible_workflow_ids=visible,
                public_only=ctx.api_key_id is not None,
            )
            if view == "current"
            else []
        )
        actions = await self._task_pending_actions(ctx, candidates)
        roots, runs, total = await workflow_run_repo.list_project_runs(
            self.db,
            organization_id=ctx.organization_id,
            project_id=project_id,
            view=view,
            visible_workflow_ids=visible,
            priority_run_ids=set(actions),
            public_only=ctx.api_key_id is not None,
            skip=skip,
            limit=limit,
        )
        if not roots:
            return ProjectWorkflowTaskList(items=[], total=total)
        workflows = await workflow_run_repo.workflows_for_runs(
            self.db,
            run_ids={run.id for run in runs},
            organization_id=ctx.organization_id,
            public_only=ctx.api_key_id is not None,
        )
        conversations = ConversationService(self.db)
        readable_sources: set[UUID] = set()
        if ctx.user_id is not None and ctx.api_key_id is None:
            for source_id in {
                run.source_conversation_id for run in runs if run.source_conversation_id is not None
            }:
                try:
                    await conversations.get_conversation(
                        source_id,
                        organization_id=ctx.organization_id,
                        user_id=ctx.user_id,
                        ctx=ctx,
                        include_favourite=False,
                    )
                except NotFoundError:
                    continue
                readable_sources.add(source_id)
        run_ids = {run.id for run in runs}
        summaries: dict[UUID, ProjectWorkflowTaskRun] = {}
        for run in runs:
            workflow = workflows[run.id]
            readable = run.source_conversation_id in readable_sources
            summaries[run.id] = ProjectWorkflowTaskRun(
                **ProjectWorkflowRunRead.model_validate(run).model_dump(
                    exclude={"retry_of_run_id"}
                ),
                workflow_name=workflow.name,
                mode=run.mode,
                retry_of_run_id=run.retry_of_run_id if run.retry_of_run_id in run_ids else None,
                source_conversation_id=run.source_conversation_id if readable else None,
                source_message_id=run.source_message_id if readable else None,
                can_open_conversation=readable,
                started_at=run.started_at,
                ended_at=run.ended_at,
                pending_action=actions.get(run.id),
            )
        items: list[ProjectWorkflowTask] = []
        for root in roots:
            children = [
                summaries[run.id]
                for run in runs
                if run.root_run_id == root.id and run.id != root.id
            ]
            summary = summaries[root.id]
            items.append(
                ProjectWorkflowTask(
                    **summary.model_dump(exclude={"pending_action", "children"}),
                    pending_action=summary.pending_action
                    or next(
                        (child.pending_action for child in children if child.pending_action), None
                    ),
                    children=children,
                )
            )
        return ProjectWorkflowTaskList(items=items, total=total)

    async def _task_pending_actions(
        self, ctx: AuthContext, runs: list[WorkflowRun]
    ) -> dict[UUID, Literal["approval", "input"]]:
        actions: dict[UUID, Literal["approval", "input"]] = {}
        for run in runs:
            if run.status == WorkflowRunStatus.WAITING_FOR_USER and await WorkflowExecutionService(
                self.db
            ).questions(ctx, run.id):
                actions[run.id] = "input"
        approval_runs = frozenset(
            run.id for run in runs if run.status == WorkflowRunStatus.WAITING_APPROVAL
        )
        if not approval_runs:
            return actions
        from app.services.workflow_execution.approvals import WorkflowApprovalService

        skip = 0
        while True:
            try:
                approvals = await WorkflowApprovalService(self.db).queue(
                    ctx,
                    statuses=[],
                    decidable=True,
                    workflow_run_ids=approval_runs,
                    skip=skip,
                    limit=50,
                )
            except AuthorizationError:
                # Seeing a run does not grant the right to read its approval queue.
                return actions
            for item in approvals.items:
                if item.can_decide and (
                    item.expires_at is None or item.expires_at > datetime.now(UTC)
                ):
                    actions[item.workflow_run_id] = "approval"
            skip += len(approvals.items)
            if not approvals.items or skip >= approvals.total:
                return actions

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
        recent = await workflow_run_repo.launch_activity(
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

    async def project_workflow(
        self, ctx: AuthContext, project_id: UUID
    ) -> ProjectWorkflowRead | None:
        """Read the runnable linked entrypoint and this project's native run chain."""
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_USE)
        entrypoint = await self._entrypoint(ctx, project_id, perm=Perm.WORKFLOWS_VIEW)
        if entrypoint is None:
            return None
        workflow, version_id = entrypoint
        version = await workflow_repo.get_version(
            self.db, version_id, organization_id=ctx.organization_id
        )
        manual = (
            self._manual_entry(WorkflowGraph.model_validate(version.graph)) if version else None
        )
        supports_brief_form = False
        if manual is not None:
            mapping, missing = self._project_input_mapping(
                TriggerInputConfig.model_validate(manual.config)
            )
            supports_brief_form = not missing and "brief" in mapping.values()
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
            can_start=manual is not None
            and await resolve_access(
                self.db, ctx, workflow, Perm.WORKFLOWS_RUN, resource_type=WORKFLOW
            ),
            supports_brief_form=supports_brief_form,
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
        entrypoint = await self._entrypoint(ctx, project_id, perm=Perm.WORKFLOWS_RUN)
        if entrypoint is None:
            raise NotFoundError(
                message="Project workflow not found", details={"project_id": project_id}
            )
        workflow, version_id = entrypoint
        version = await workflow_repo.get_version(
            self.db, version_id, organization_id=ctx.organization_id
        )
        if version is None:
            raise NotFoundError(message="Project workflow version not found")
        manual = self._manual_entry(WorkflowGraph.model_validate(version.graph))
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
    def _manual_entry(graph: WorkflowGraph) -> NodeInstance | None:
        return next(
            (node for node in entry_nodes(graph) if node.definition_id == MANUAL),
            None,
        )

    @staticmethod
    def _project_input_mapping(config: TriggerInputConfig) -> tuple[dict[str, str], set[str]]:
        canonical = ("project_id", "brief", "reference")
        if config.fields:
            required = {field.name for field in config.fields if field.required}
            text = {field.name for field in config.fields if field.type == "text"}
        elif config.input_schema is not None:
            schema = config.input_schema
            # TriggerInputConfig validates these keywords against the JSON Schema metaschema.
            properties = cast("dict[str, JsonValue]", schema.get("properties", {}))
            required = set(cast("list[str]", schema.get("required", [])))
            # Older material fields omitted the type constraint. The native
            # validator still checks their remaining declared constraints.
            text = {
                name
                for name, value in properties.items()
                if isinstance(value, dict) and value.get("type") in (None, "string")
            }
        else:
            return {name: name for name in canonical}, set()
        mapping = {name: name for name in canonical if name in text}
        missing = required - mapping.keys()
        if len(missing) == 1 and text - mapping.keys() == missing:
            mapping[missing.pop()] = "brief"
        return mapping, missing

    @staticmethod
    def _project_start_input(
        config: TriggerInputConfig, project_id: UUID, data: ProjectWorkflowStart
    ) -> dict[str, str]:
        """Fit the project form to declared manual fields; keep project authority in run metadata."""
        values = {"project_id": str(project_id), "brief": data.brief, "reference": data.reference}
        mapping, missing = ProjectResourceService._project_input_mapping(config)
        if missing:
            raise BadRequestError(
                message="Project workflow requires inputs this form cannot supply",
                details={"fields": sorted(missing)},
            )
        return {name: values[source] for name, source in mapping.items()}

    async def _entrypoint(
        self, ctx: AuthContext, project_id: UUID, *, perm: Perm
    ) -> tuple[Workflow, UUID] | None:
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
            or (version_id := workflow.current_version_id) is None
            or MANUAL not in (workflow.live_triggers or [workflow.live_trigger])
            or not await resolve_access(self.db, ctx, workflow, perm, resource_type=WORKFLOW)
        ):
            return None
        return workflow, version_id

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
