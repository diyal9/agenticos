"""Durable score export uses committed worker data and preserves retryable failures."""

from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.services.langfuse_quality import LangfuseScoreSyncResult, LangfuseUnavailableError
from app.worker.jobs import SyncLangfuseScore
from app.worker.tasks import langfuse_tasks

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize("outage", [False, True])
async def test_worker_exports_committed_score_or_retries_failure(
    monkeypatch: pytest.MonkeyPatch, outage: bool
) -> None:
    db = AsyncMock()
    context = AsyncMock()
    context.__aenter__.return_value = db
    monkeypatch.setattr(langfuse_tasks, "get_worker_db_context", lambda: context)
    result = LangfuseScoreSyncResult(accepted=2)
    sync = AsyncMock(return_value=result)
    if outage:
        sync.side_effect = LangfuseUnavailableError(details={})
    monkeypatch.setattr(langfuse_tasks, "sync_score", sync)
    job = SyncLangfuseScore(organization_id=uuid4(), dataset_id=uuid4(), score_id=uuid4())
    if outage:
        with pytest.raises(LangfuseUnavailableError):
            await langfuse_tasks.sync_langfuse_score(job)
    else:
        assert await langfuse_tasks.sync_langfuse_score(job) == result
    sync.assert_awaited_once_with(db, job.organization_id, job.dataset_id, job.score_id)
    context.__aexit__.assert_awaited_once()
