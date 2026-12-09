"""Server-side Langfuse prompt retrieval with explicit organization authority."""

import hashlib
import re
from urllib.parse import quote
from uuid import NAMESPACE_URL, UUID, uuid5

import httpx
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import AppException, BadRequestError, NotFoundError
from app.core.langfuse_setup import credentials, langfuse_base_url
from app.core.permissions import AuthContext, Perm
from app.repositories import agent_run_repo, case_score_repo
from app.repositories import workflow as workflow_repo
from app.schemas.langfuse_quality import LangfusePromptPin, LangfusePromptSnapshot
from app.schemas.scoring import ScorerResult
from app.services.access import WORKFLOW, resolve_access


class LangfuseUnavailableError(AppException):
    message = "Langfuse is unavailable; the saved workflow has not changed"
    code = "LANGFUSE_UNAVAILABLE"
    status_code = 503


class _TextPrompt(BaseModel):
    id: str
    name: str
    version: int = Field(ge=1)
    type: str
    prompt: str = Field(max_length=20_000)


class LangfuseScoreSyncResult(BaseModel):
    accepted: int = Field(default=0, ge=0)
    rejected: int = Field(default=0, ge=0)


def require_langfuse_organization(organization_id: UUID) -> None:
    if organization_id != settings.LANGFUSE_ORGANIZATION_ID:
        raise NotFoundError(message="Langfuse is not configured for this organization", details={})


async def fetch_prompt(data: LangfusePromptPin) -> LangfusePromptSnapshot:
    """Retrieve exactly one text version; variables are substituted once, without evaluation."""
    auth = credentials()
    base = langfuse_base_url()
    if auth is None or base is None:
        raise LangfuseUnavailableError(details={})
    try:
        async with httpx.AsyncClient(
            timeout=10, follow_redirects=False, proxy=settings.LANGFUSE_PROXY_URL
        ) as client:
            response = await client.get(
                f"{base}/api/public/v2/prompts/{quote(data.name, safe='')}",
                params={"version": data.version},
                auth=auth,
            )
            if response.status_code == 404:
                raise NotFoundError(
                    message="Langfuse prompt version not found", details={"version": data.version}
                )
            response.raise_for_status()
            prompt = _TextPrompt.model_validate(response.json())
    except (httpx.HTTPError, ValidationError, ValueError) as exc:
        raise LangfuseUnavailableError(details={}) from exc
    if prompt.type != "text" or prompt.name != data.name or prompt.version != data.version:
        raise BadRequestError(message="Select an exact text prompt version", details={})
    variables = set(re.findall(r"\{\{\s*([a-zA-Z_][a-zA-Z_0-9]*)\s*\}\}", prompt.prompt))
    if variables != set(data.variables):
        raise BadRequestError(
            message="Supply exactly the prompt variables", details={"variables": sorted(variables)}
        )
    text = re.sub(
        r"\{\{\s*([a-zA-Z_][a-zA-Z_0-9]*)\s*\}\}",
        lambda match: data.variables[match.group(1)],
        prompt.prompt,
    )
    if not text or len(text) > 20_000:
        raise BadRequestError(
            message="Compiled prompt must contain 1 to 20000 characters", details={}
        )
    return LangfusePromptSnapshot(
        id=prompt.id,
        name=prompt.name,
        version=prompt.version,
        text=text,
        sha256=hashlib.sha256(text.encode()).hexdigest(),
    )


class LangfuseQualityService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def resolve_prompt(
        self, ctx: AuthContext, workflow_id: UUID, node_id: UUID, data: LangfusePromptPin
    ) -> LangfusePromptSnapshot:
        require_langfuse_organization(ctx.organization_id)
        from app.services.langfuse_credentials import refresh_credentials

        await refresh_credentials(self.db, ctx.organization_id)
        workflow = await workflow_repo.get(
            self.db, workflow_id, organization_id=ctx.organization_id
        )
        if workflow is None or not await resolve_access(
            self.db, ctx, workflow, Perm.WORKFLOWS_EDIT, resource_type=WORKFLOW
        ):
            raise NotFoundError(message="Workflow not found", details={"workflow_id": workflow_id})
        if not workflow.draft_graph:
            raise BadRequestError(message="Select an Ask a model step", details={})
        node = next(
            (node for node in workflow.draft_graph["nodes"] if str(node["id"]) == str(node_id)),
            None,
        )
        if node is None or node["definition_id"] != "ai.prompt":
            raise BadRequestError(
                message="Select an Ask a model step", details={"node_id": node_id}
            )
        return await fetch_prompt(data)


async def enqueue_score(
    db: AsyncSession, organization_id: UUID, dataset_id: UUID, score_id: UUID
) -> None:
    """Queue in the score transaction; inactive integrations have no export side effects."""
    if organization_id != settings.LANGFUSE_ORGANIZATION_ID:
        return
    from app.services.langfuse_credentials import refresh_credentials

    await refresh_credentials(db, organization_id)
    if credentials() is None:
        return
    from app.services.background_jobs import enqueue
    from app.worker.jobs import SYNC_LANGFUSE_SCORE, SyncLangfuseScore

    await enqueue(
        db,
        SYNC_LANGFUSE_SCORE,
        SyncLangfuseScore(
            organization_id=organization_id, dataset_id=dataset_id, score_id=score_id
        ),
        organization_id=organization_id,
        concurrency_key=f"langfuse-score:{score_id}",
    )


async def sync_score(
    db: AsyncSession, organization_id: UUID, dataset_id: UUID, score_id: UUID
) -> LangfuseScoreSyncResult:
    """Read the latest committed verdict so queued old reviews cannot overwrite a newer one.

    IDs and timestamps are stable across retries. Raw answers, reasons and review notes
    are deliberately absent from this metadata-only projection.
    """
    require_langfuse_organization(organization_id)
    from app.services.langfuse_credentials import refresh_credentials

    await refresh_credentials(db, organization_id)
    auth = credentials()
    base = langfuse_base_url()
    if auth is None or base is None:
        raise LangfuseUnavailableError(details={})
    score = await case_score_repo.get(
        db, score_id, organization_id=organization_id, dataset_id=dataset_id
    )
    if score is None or score.run_id is None:
        return LangfuseScoreSyncResult()
    run = await agent_run_repo.get_run(db, score.run_id, organization_id=organization_id)
    if run is None or run.logfire_trace_id is None or run.trace_provider != "langfuse":
        return LangfuseScoreSyncResult()
    metadata = {
        "dataset_id": str(dataset_id),
        "score_id": str(score.id),
        "case_id": str(score.case_id),
        "agent_run_id": str(score.run_id),
    }
    scores: list[dict[str, object]] = []
    for index, raw in enumerate(score.results):
        result = ScorerResult.model_validate(raw)
        if result.score is None or result.status not in ("pass", "fail"):
            continue
        scores.append(
            {
                "id": str(
                    uuid5(NAMESPACE_URL, f"agenticos:{organization_id}:{score.id}:auto:{index}")
                ),
                "traceId": run.logfire_trace_id,
                "name": f"{result.scorer}:{result.name}",
                "dataType": "NUMERIC",
                "value": result.score,
                "timestamp": score.created_at.isoformat(),
                "metadata": {**metadata, "scorer": result.scorer, "judge": score.judge},
            }
        )
    human_id = str(uuid5(NAMESPACE_URL, f"agenticos:{organization_id}:{score.id}:human"))
    if score.human_passed is not None:
        scores.append(
            {
                "id": human_id,
                "traceId": run.logfire_trace_id,
                "name": "human:accepted",
                "dataType": "BOOLEAN",
                "value": int(score.human_passed),
                "timestamp": score.created_at.isoformat(),
                "metadata": {**metadata, "scorer": "human"},
            }
        )
    try:
        async with httpx.AsyncClient(
            timeout=10, follow_redirects=False, auth=auth, proxy=settings.LANGFUSE_PROXY_URL
        ) as client:
            if scores:
                response = await client.post(f"{base}/api/public/scores", json=scores)
                if response.status_code == 207:
                    return LangfuseScoreSyncResult.model_validate(response.json())
                response.raise_for_status()
            if score.human_passed is None:
                response = await client.delete(f"{base}/api/public/scores/{human_id}")
                if response.status_code != 404:
                    response.raise_for_status()
    except httpx.HTTPError as exc:
        raise LangfuseUnavailableError(
            message="Langfuse score export failed; retry the export job", details={}
        ) from exc
    return LangfuseScoreSyncResult(accepted=len(scores))
