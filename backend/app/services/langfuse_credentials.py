"""Refresh deployment-bound Langfuse authentication from the existing Vault."""

import asyncio
import logging
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import AppException
from app.core.langfuse_setup import cache_vault_credentials, langfuse_base_url
from app.services.organization_secret import OrganizationSecretService

logger = logging.getLogger(__name__)
_refresh_lock = asyncio.Lock()


async def refresh_credentials(db: AsyncSession, organization_id: UUID) -> bool:
    """Read each operation's current value; a revoked binding never falls back to old files."""
    secret_id = settings.LANGFUSE_CREDENTIAL_SECRET_ID
    if secret_id is None:
        return True
    if organization_id != settings.LANGFUSE_ORGANIZATION_ID:
        return False
    async with _refresh_lock:
        base = langfuse_base_url()
        if base is None:
            cache_vault_credentials(None)
            return False
        try:
            value = await OrganizationSecretService(db).langfuse_credentials(
                organization_id, secret_id, base_url=base
            )
        except AppException:
            cache_vault_credentials(None)
            logger.warning("langfuse_vault_credential_unavailable")
            return False
        cache_vault_credentials(value)
        return value is not None
