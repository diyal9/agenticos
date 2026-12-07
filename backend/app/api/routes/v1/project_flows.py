"""Business milestone flow on an opted-in project.

The flow tracks selected input and deliverable versions. Native Workflow and
Workbench retain ownership of their execution graphs and technical approvals.
"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Path, status

from app.api.deps import Auth, ProjectFlowSvc, key_needs, limit_workflow_run, require
from app.api.public_api import PUBLIC
from app.core.permissions import Perm
from app.schemas.project_flow import (
    BuildSignoffCreate,
    DeliverableVersionCreate,
    ExecutionsRead,
    ExecutionStart,
    ExecutionView,
    MilestoneWorkflowRead,
    MilestoneWorkflowStart,
    NodeDiscussionCreate,
    ProjectFlowCreate,
    ProjectFlowRead,
    ReviewDecisionCreate,
    WorkflowProjectBinding,
)
from app.schemas.workflow_run import WorkflowRunRead

router = APIRouter(dependencies=[PUBLIC])


@router.get(
    "/flow/workflow-bindings",
    response_model=list[WorkflowProjectBinding],
    dependencies=[Depends(require(Perm.PROJECTS_VIEW))],
)
async def list_workflow_project_bindings(service: ProjectFlowSvc, ctx: Auth) -> Any:
    """List production workflow bindings visible through both project and workflow access."""
    return await service.workflow_project_bindings(ctx)


@router.get(
    "/{project_id}/flow/nodes/{node_key}/workflow", response_model=MilestoneWorkflowRead | None
)
async def get_milestone_workflow(
    project_id: UUID, node_key: str, service: ProjectFlowSvc, ctx: Auth
) -> Any:
    """Read the native workflow and its runs for this milestone."""
    return await service.milestone_workflow(ctx, project_id, node_key)


@router.post(
    "/{project_id}/flow/nodes/{node_key}/workflow",
    response_model=WorkflowRunRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(limit_workflow_run)],
)
async def start_milestone_workflow(
    project_id: UUID,
    node_key: str,
    data: MilestoneWorkflowStart,
    service: ProjectFlowSvc,
    ctx: Auth,
) -> Any:
    """Start the published workflow with this project's milestone context."""
    return await service.start_milestone_workflow(ctx, project_id, node_key, data)


@router.get("/{project_id}/flow/nodes/{node_key}/executions", response_model=ExecutionsRead)
async def list_executions(
    project_id: UUID, node_key: str, service: ProjectFlowSvc, ctx: Auth
) -> Any:
    """Read provider state for runs admitted by this project milestone."""
    return await service.executions(ctx, project_id, node_key)


@router.post(
    "/{project_id}/flow/nodes/{node_key}/executions",
    response_model=ExecutionView,
    dependencies=[Depends(key_needs(Perm.AGENTS_RUN))],
)
async def start_execution(
    project_id: UUID, node_key: str, data: ExecutionStart, service: ProjectFlowSvc, ctx: Auth
) -> Any:
    """Send one immutable, accepted version set to its configured provider."""
    return await service.start_execution(ctx, project_id, node_key, data)


@router.get("/{project_id}/flow", response_model=ProjectFlowRead | None)
async def read_project_flow(project_id: UUID, service: ProjectFlowSvc, ctx: Auth) -> Any:
    """Return the project's opted-in flow, or null if no template was chosen."""
    return await service.read(ctx, project_id, include_pending_build=True)


@router.post(
    "/{project_id}/flow/nodes/production/executions/{execution_id}/sign-off",
    response_model=ProjectFlowRead,
)
async def signoff_workbench_build(
    project_id: UUID,
    data: BuildSignoffCreate,
    service: ProjectFlowSvc,
    ctx: Auth,
    execution_id: str = Path(pattern=r"^agenticos-[a-f0-9-]{32,36}$"),
) -> Any:
    """Sign a verified Workbench build and close the production milestone as one decision."""
    return await service.signoff_build(ctx, project_id, execution_id, data)


@router.post(
    "/{project_id}/flow", response_model=ProjectFlowRead, status_code=status.HTTP_201_CREATED
)
async def initialize_project_flow(
    project_id: UUID, data: ProjectFlowCreate, service: ProjectFlowSvc, ctx: Auth
) -> Any:
    """Enable a pinned mobile-game template once; repeated calls return the same flow."""
    return await service.initialize(ctx, project_id, data.template_key)


@router.post(
    "/{project_id}/flow/nodes/{node_key}/discussion",
    response_model=ProjectFlowRead,
    dependencies=[Depends(key_needs(Perm.AGENTS_RUN))],
)
async def open_node_discussion(
    project_id: UUID, node_key: str, data: NodeDiscussionCreate, service: ProjectFlowSvc, ctx: Auth
) -> Any:
    """Open the same project conversation on every visit to this milestone."""
    return await service.open_discussion(ctx, project_id, node_key, data.title)


@router.post(
    "/{project_id}/flow/nodes/{node_key}/deliverables",
    response_model=ProjectFlowRead,
    status_code=status.HTTP_201_CREATED,
)
async def register_deliverable(
    project_id: UUID,
    node_key: str,
    data: DeliverableVersionCreate,
    service: ProjectFlowSvc,
    ctx: Auth,
) -> Any:
    """Register a manual candidate with immutable input version references."""
    return await service.add_deliverable(ctx, project_id, node_key, data)


@router.post(
    "/{project_id}/flow/nodes/{node_key}/deliverables/{deliverable_id}/decisions",
    response_model=ProjectFlowRead,
    status_code=status.HTTP_201_CREATED,
)
async def decide_deliverable(
    project_id: UUID,
    node_key: str,
    deliverable_id: UUID,
    data: ReviewDecisionCreate,
    service: ProjectFlowSvc,
    ctx: Auth,
) -> Any:
    """Sign one review dimension on one candidate; returned candidates require a new version."""
    return await service.decide(ctx, project_id, node_key, deliverable_id, data)
