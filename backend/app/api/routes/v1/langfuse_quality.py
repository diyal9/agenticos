"""Pin a managed prompt into an authorized workflow draft."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter

from app.api.deps import Auth, LangfuseQualitySvc
from app.schemas.langfuse_quality import LangfusePromptPin, LangfusePromptSnapshot

router = APIRouter()


@router.post(
    "/{workflow_id}/steps/{node_id}/langfuse-prompt/resolve", response_model=LangfusePromptSnapshot
)
async def resolve_prompt(
    workflow_id: UUID,
    node_id: UUID,
    data: LangfusePromptPin,
    ctx: Auth,
    service: LangfuseQualitySvc,
) -> Any:
    """Resolve an exact text version for the editor's existing draft autosave path."""
    return await service.resolve_prompt(ctx, workflow_id, node_id, data)
