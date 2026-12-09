"""Project committed rule, judge and human scores to the configured Langfuse project."""

from app.db.session import get_worker_db_context
from app.services.langfuse_quality import LangfuseScoreSyncResult, sync_score
from app.worker.jobs import SyncLangfuseScore


async def sync_langfuse_score(job: SyncLangfuseScore) -> LangfuseScoreSyncResult:
    async with get_worker_db_context() as db:
        return await sync_score(db, job.organization_id, job.dataset_id, job.score_id)
