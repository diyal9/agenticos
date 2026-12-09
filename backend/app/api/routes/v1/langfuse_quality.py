"""Pin a managed prompt into an authorized workflow draft."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.deps import Auth, DBSession
from app.schemas.langfuse_quality import LangfusePromptPin, LangfusePromptSnapshot
from app.services.langfuse_quality import LangfuseQualityService

router = APIRouter()


def get_langfuse_quality_service(db: DBSession) -> LangfuseQualityService:
    return LangfuseQualityService(db)


@router.post(
    "/{workflow_id}/steps/{node_id}/langfuse-prompt/resolve", response_model=LangfusePromptSnapshot
)
async def resolve_prompt(
    workflow_id: UUID,
    node_id: UUID,
    data: LangfusePromptPin,
    ctx: Auth,
    service: Annotated[LangfuseQualityService, Depends(get_langfuse_quality_service)],
) -> Any:
    """Resolve an exact text version for the editor's existing draft autosave path."""
    return await service.resolve_prompt(ctx, workflow_id, node_id, data)
