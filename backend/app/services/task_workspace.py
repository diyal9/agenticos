"""Project task workspaces backed by durable task records and their live audience."""

import hashlib
import json
import os
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AuthorizationError, ConflictError, NotFoundError
from app.core.permissions import AuthContext, Perm
from app.db.models.task_board import TaskBoard, TaskWorkflowRunLink
from app.repositories import task as task_repo
from app.repositories import virtual_table_repo
from app.repositories import workflow as workflow_repo
from app.schemas.conversation import ConversationCreate
from app.schemas.task import (
    ProjectTaskBoardRead,
    ProjectTaskCreate,
    TaskConversationRead,
    TaskCreate,
    TaskRead,
    TaskStatus,
    TaskWorkflowRunRead,
    TaskWorkflowStart,
    TaskWorkflowStarted,
    TaskWorkspaceRead,
)
from app.services.conversation import ConversationService
from app.services.project import ProjectService
from app.services.task_access import board_allows, scope_allows
from app.services.tasks import TaskService
from app.services.workflow_execution.exceptions import WorkflowRunNotFoundError
from app.services.workflow_execution.facade import WorkflowExecutionService
from app.workflows.graph.model import WorkflowGraph


class TaskWorkspaceService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.tasks = TaskService(db)

    async def board(
        self,
        ctx: AuthContext,
        project_id: UUID,
        *,
        skip: int,
        limit: int,
        search: str | None = None,
        status: TaskStatus | None = None,
    ) -> ProjectTaskBoardRead:
        await ProjectService(self.db).get(ctx, project_id)
        board = await task_repo.for_scope(self.db, ctx.organization_id, "project", project_id)
        can_create = await scope_allows(self.db, ctx, "project", project_id, edit=True)
        if board is None:
            can_create = can_create and ctx.has(Perm.TABLES_CREATE)
            return ProjectTaskBoardRead(board=None, items=[], has_more=False, can_create=can_create)
        if not await board_allows(self.db, ctx, board, Perm.TABLES_VIEW):
            raise NotFoundError(message="Task board not found")
        tasks = await self.tasks.list_tasks(
            ctx,
            board.table_id,
            skip=skip,
            limit=limit,
            search=(search or "").strip() or None,
            status=status,
        )
        board_read = await self.tasks._board_read(ctx, board)
        return ProjectTaskBoardRead(
            board=board_read,
            items=tasks.items,
            has_more=tasks.has_more,
            can_create=board_read.can_edit,
        )

    async def create(self, ctx: AuthContext, project_id: UUID, data: ProjectTaskCreate) -> TaskRead:
        await ProjectService(self.db).get(ctx, project_id, perm=Perm.PROJECTS_USE)
        if data.source_conversation_id is not None:
            await self._conversation(ctx, data.source_conversation_id)
        task = await self.tasks.create(
            ctx,
            TaskCreate(
                scope="project",
                scope_id=project_id,
                title=data.title,
                description=data.description,
                external_id=data.external_id,
                next_actor="user",
            ),
        )
        if data.source_conversation_id is not None:
            link = await task_repo.link(self.db, task.id)
            if link is None:
                raise RuntimeError("Task record has no lifecycle binding")
            if link.source_conversation_id not in (None, data.source_conversation_id):
                raise ConflictError(message="External ID belongs to a task with another source")
            link.source_conversation_id = data.source_conversation_id
            await task_repo.flush(self.db)
        return task

    async def workspace(self, ctx: AuthContext, task_id: UUID) -> TaskWorkspaceRead:
        task, board = await self._project_task(ctx, task_id)
        link = await task_repo.link(self.db, task_id)
        working = await self._visible_conversation(
            ctx, link.workspace_conversation_id if link is not None else None
        )
        source = await self._visible_conversation(
            ctx, link.source_conversation_id if link is not None else None
        )
        runs: list[TaskWorkflowRunRead] = []
        executions = WorkflowExecutionService(self.db)
        for item in await task_repo.workflow_run_links(self.db, ctx.organization_id, task_id):
            try:
                run = await executions.get(ctx, item.workflow_run_id)
            except WorkflowRunNotFoundError:
                continue
            workflow = await workflow_repo.get(
                self.db, run.workflow_id, organization_id=ctx.organization_id
            )
            if workflow is None:
                continue
            runs.append(
                TaskWorkflowRunRead(
                    id=run.id,
                    workflow_id=run.workflow_id,
                    workflow_name=workflow.name,
                    status=run.status,
                    workflow_version_id=run.workflow_version_id,
                    created_at=run.created_at,
                )
            )
        table = await virtual_table_repo.get_table(
            self.db, board.table_id, organization_id=ctx.organization_id
        )
        can_edit = (
            table is not None
            and table.archived_at is None
            and await board_allows(self.db, ctx, board, Perm.TABLES_EDIT)
        )
        try:
            await ProjectService(self.db).get(ctx, task.scope_id, perm=Perm.PROJECTS_USE)
            can_run = can_edit
        except AuthorizationError:
            can_run = False
        return TaskWorkspaceRead(
            task=task,
            project_id=task.scope_id,
            working_conversation=working,
            source_conversation=source,
            runs=runs,
            can_edit=can_edit,
            can_run=can_run,
        )

    async def ensure_conversation(self, ctx: AuthContext, task_id: UUID) -> TaskConversationRead:
        task, board = await self._project_task(ctx, task_id)
        if not await board_allows(self.db, ctx, board, Perm.TABLES_EDIT):
            raise NotFoundError(message="Task not found")
        await ProjectService(self.db).check_can_start(ctx, task.scope_id)
        await self._require_live_board(ctx, board)
        if await task_repo.record(self.db, task_id, ctx.organization_id, lock=True) is None:
            raise NotFoundError(message="Task not found")
        link = await task_repo.link(self.db, task_id)
        if link is None:
            raise NotFoundError(message="Task not found")
        # `TaskService.get` may have loaded this link before the record lock waited.
        await self.db.refresh(link)
        if link.workspace_conversation_id is not None:
            existing = await self._visible_conversation(ctx, link.workspace_conversation_id)
            if existing is not None:
                return existing
            raise NotFoundError(message="Working conversation not found")
        conversation = await ConversationService(self.db).create_conversation(
            ConversationCreate(
                title=task.title,
                user_id=ctx.user_id,
                organization_id=ctx.organization_id,
                project_id=task.scope_id,
            )
        )
        link.workspace_conversation_id = conversation.id
        await task_repo.flush(self.db)
        return TaskConversationRead(id=conversation.id, title=conversation.title)

    async def start_workflow(
        self, ctx: AuthContext, task_id: UUID, data: TaskWorkflowStart
    ) -> TaskWorkflowStarted:
        task, board = await self._project_task(ctx, task_id)
        if not await board_allows(self.db, ctx, board, Perm.TABLES_EDIT):
            raise NotFoundError(message="Task not found")
        await ProjectService(self.db).get(ctx, task.scope_id, perm=Perm.PROJECTS_USE)
        await self._require_live_board(ctx, board)
        record = await task_repo.record(self.db, task_id, ctx.organization_id, lock=True)
        if record is None:
            raise NotFoundError(message="Task not found")
        request_hash = hashlib.sha256(
            json.dumps(
                data.model_dump(mode="json", include={"workflow_id", "input", "expected_revision"}),
                sort_keys=True,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        prior = await task_repo.workflow_run_request(
            self.db, ctx.organization_id, task_id, data.client_request_id
        )
        executions = WorkflowExecutionService(self.db)
        if prior is not None:
            if prior.request_hash != request_hash:
                raise ConflictError(message="Client request ID was used for another workflow run")
            return TaskWorkflowStarted.model_validate(
                (await executions.get(ctx, prior.workflow_run_id)).model_dump()
                | {"task_id": task_id}
            )
        if record.revision != data.expected_revision:
            raise ConflictError(message="Task changed; reload before starting the workflow")
        workflow = await executions._authorize(ctx, data.workflow_id, Perm.WORKFLOWS_RUN)
        await executions._require_project_launch(ctx, data.workflow_id, task.scope_id)
        milestone_bindings = json.loads(os.environ.get("AGENTICOS_MILESTONE_WORKFLOWS", "{}"))
        prefix = f"{ctx.organization_id}/{task.scope_id}/"
        for key, bound_id in milestone_bindings.items():
            if key.startswith(prefix) and bound_id == str(data.workflow_id):
                raise ConflictError(
                    message="Start this workflow from its project milestone",
                    details={
                        "project_id": str(task.scope_id),
                        "node_key": key.removeprefix(prefix),
                    },
                )
        if workflow.current_version_id is not None:
            version = await workflow_repo.get_version(
                self.db, workflow.current_version_id, organization_id=ctx.organization_id
            )
            if version is not None:
                graph = WorkflowGraph.model_validate(version.graph)
                entry = graph.node_by_id[graph.entry_node_id]
                if (
                    entry.definition_id.startswith("trigger.")
                    and entry.definition_id != "trigger.manual"
                ):
                    raise ConflictError(
                        message="Choose a workflow whose primary entry starts manually"
                    )
        run = await executions.start(
            ctx, data.workflow_id, run_input=data.input, project_id=task.scope_id
        )
        await task_repo.add_workflow_run_link(
            self.db,
            TaskWorkflowRunLink(
                organization_id=ctx.organization_id,
                task_record_id=task_id,
                workflow_run_id=run.id,
                client_request_id=data.client_request_id,
                request_hash=request_hash,
                task_revision=record.revision,
                created_by=ctx.user_id,
            ),
        )
        return TaskWorkflowStarted.model_validate(run.model_dump() | {"task_id": task_id})

    async def _project_task(self, ctx: AuthContext, task_id: UUID) -> tuple[TaskRead, TaskBoard]:
        task = await self.tasks.get(ctx, task_id)
        if task.scope != "project":
            raise NotFoundError(message="Task not found")
        board = await task_repo.for_scope(self.db, ctx.organization_id, "project", task.scope_id)
        if board is None:
            raise NotFoundError(message="Task not found")
        return task, board

    async def _require_live_board(self, ctx: AuthContext, board: TaskBoard) -> None:
        # Match Virtual Table writes: archive holds UPDATE, these operations hold SHARE
        # through admission and conflict with an archive until their transaction ends.
        table = await virtual_table_repo.get_table(
            self.db, board.table_id, organization_id=ctx.organization_id, for_share=True
        )
        if table is None or table.archived_at is not None:
            raise ConflictError(message="This task board is archived")

    async def _conversation(self, ctx: AuthContext, conversation_id: UUID) -> TaskConversationRead:
        conversation = await ConversationService(self.db).get_conversation(
            conversation_id,
            organization_id=ctx.organization_id,
            user_id=ctx.user_id,
            ctx=ctx,
            include_favourite=False,
        )
        return TaskConversationRead(id=conversation.id, title=conversation.title)

    async def _visible_conversation(
        self, ctx: AuthContext, conversation_id: UUID | None
    ) -> TaskConversationRead | None:
        if conversation_id is None:
            return None
        try:
            return await self._conversation(ctx, conversation_id)
        except NotFoundError:
            return None
