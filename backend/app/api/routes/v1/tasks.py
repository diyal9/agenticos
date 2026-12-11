"""Durable tasks: the same records displayed in Tables and linked from chats."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.deps import (
    Auth,
    DurableTaskSvc,
    TaskWorkspaceSvc,
    key_needs,
    limit_workflow_run,
    require,
)
from app.api.public_api import PUBLIC
from app.core.permissions import Perm
from app.schemas.task import (
    BoardEnsure,
    TaskBoardRead,
    TaskConversationRead,
    TaskCreate,
    TaskList,
    TaskRead,
    TaskUpdate,
    TaskWorkflowStart,
    TaskWorkflowStarted,
    TaskWorkspaceRead,
)

router = APIRouter(dependencies=[PUBLIC, Depends(key_needs(Perm.TABLES_VIEW))])


@router.get(
    "/boards", response_model=list[TaskBoardRead], dependencies=[Depends(require(Perm.TABLES_VIEW))]
)
async def list_boards(ctx: Auth, service: DurableTaskSvc) -> Any:
    """List accessible boards without creating empty tables."""
    return await service.boards(ctx)


@router.post("/boards", response_model=TaskBoardRead)
async def ensure_board(data: BoardEnsure, ctx: Auth, service: DurableTaskSvc) -> Any:
    """Create a scope's board on first use, or return the existing one."""
    return await service.open_board(ctx, data)


@router.get("", response_model=TaskList)
async def list_tasks(
    ctx: Auth,
    service: DurableTaskSvc,
    table_id: UUID,
    skip: int = Query(default=0, ge=0, le=10000),
    limit: int = Query(default=50, ge=1, le=100),
) -> Any:
    """Read a page of tasks through its board's live audience."""
    return await service.list_tasks(ctx, table_id, skip=skip, limit=limit)


@router.post("", response_model=TaskRead, status_code=201)
async def create_task(data: TaskCreate, ctx: Auth, service: DurableTaskSvc) -> Any:
    """Persist a commitment; an assigned agent runs once at Start at or immediately."""
    return await service.create(ctx, data)


@router.get("/{task_id}/workspace", response_model=TaskWorkspaceRead)
async def get_task_workspace(task_id: UUID, ctx: Auth, service: TaskWorkspaceSvc) -> Any:
    """Read a project task and only the conversations and runs this caller can open."""
    return await service.workspace(ctx, task_id)


@router.post("/{task_id}/working-conversation", response_model=TaskConversationRead)
async def ensure_task_working_conversation(
    task_id: UUID, ctx: Auth, service: TaskWorkspaceSvc
) -> Any:
    """Create this task's one stable project conversation, or return the existing one."""
    return await service.ensure_conversation(ctx, task_id)


@router.post(
    "/{task_id}/workflow-runs",
    response_model=TaskWorkflowStarted,
    status_code=201,
    dependencies=[Depends(limit_workflow_run)],
)
async def start_task_workflow(
    task_id: UUID, data: TaskWorkflowStart, ctx: Auth, service: TaskWorkspaceSvc
) -> Any:
    """Start a linked published workflow once per task/client request and revision."""
    return await service.start_workflow(ctx, task_id, data)


@router.get("/{task_id}", response_model=TaskRead)
async def get_task(task_id: UUID, ctx: Auth, service: DurableTaskSvc) -> Any:
    """Describe one task and the working chat its caller may open."""
    return await service.get(ctx, task_id)


@router.put("/{task_id}", response_model=TaskRead)
async def update_task(task_id: UUID, data: TaskUpdate, ctx: Auth, service: DurableTaskSvc) -> Any:
    """Replace task fields at an expected revision; stale edits return conflict."""
    return await service.update(ctx, task_id, data)
