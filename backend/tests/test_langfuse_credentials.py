"""Vault replacement reaches API and worker runtimes through the same reader."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest

from app.core.config import settings
from app.core.exceptions import BadRequestError
from app.core.langfuse_setup import credentials
from app.core.secret_kinds import HttpCredentialSecret
from app.services.langfuse_credentials import refresh_credentials
from app.services.organization_secret import OrganizationSecretService

pytestmark = pytest.mark.anyio


async def test_refresh_clears_revoked_or_missing_configuration(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    org = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", org)
    monkeypatch.setattr(settings, "LANGFUSE_CREDENTIAL_SECRET_ID", uuid4())
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", None)
    monkeypatch.setattr("app.core.langfuse_setup._vault_credentials", ("public", "old"))
    assert not await refresh_credentials(AsyncMock(), org)
    assert credentials() is None
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", "https://tracing.example.test")
    with patch.object(
        OrganizationSecretService,
        "langfuse_credentials",
        new=AsyncMock(side_effect=BadRequestError(message="Vault denied", details={})),
    ):
        assert not await refresh_credentials(AsyncMock(), org)
    assert credentials() is None


async def test_rotation_and_revocation_do_not_use_file_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CREDENTIAL_SECRET_ID", uuid4())
    monkeypatch.setattr(settings, "LANGFUSE_BASE_URL", "https://tracing.example.test")
    monkeypatch.setattr("app.core.langfuse_setup._vault_credentials", None)
    with patch.object(
        OrganizationSecretService,
        "langfuse_credentials",
        new=AsyncMock(side_effect=[("public", "first"), ("public", "replacement"), None]),
    ):
        db = AsyncMock()
        assert await refresh_credentials(db, organization_id)
        assert credentials() == ("public", "first")
        assert await refresh_credentials(db, organization_id)
        assert credentials() == ("public", "replacement")
        assert not await refresh_credentials(db, organization_id)
        assert credentials() is None


@pytest.mark.parametrize("origin", ["https://tracing.example.test", "https://other.example.test"])
async def test_trusted_vault_reader_enforces_sealed_destination(origin: str) -> None:
    organization_id, secret_id = uuid4(), uuid4()
    row = SimpleNamespace(
        kind="http_credential", sealed_secret="opaque", key_version=1, endpoints=[]
    )
    value = HttpCredentialSecret(username="public-test", token="secret-test", origins=(origin,))
    with (
        patch(
            "app.services.organization_secret.organization_secret_repo.get",
            new=AsyncMock(return_value=row),
        ) as get,
        patch("app.services.organization_secret.unseal_kind", return_value=value),
    ):
        result = await OrganizationSecretService(AsyncMock()).langfuse_credentials(
            organization_id, secret_id, base_url="https://tracing.example.test"
        )
    get.assert_awaited_once_with(get.call_args.args[0], secret_id, organization_id=organization_id)
    assert (result is not None) == (origin == "https://tracing.example.test")


@pytest.mark.security
async def test_other_tenant_and_deleted_reference_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "LANGFUSE_CREDENTIAL_SECRET_ID", uuid4())
    with patch.object(OrganizationSecretService, "langfuse_credentials", new=AsyncMock()) as read:
        assert not await refresh_credentials(AsyncMock(), uuid4())
        read.assert_not_awaited()
    with patch(
        "app.services.organization_secret.organization_secret_repo.get",
        new=AsyncMock(return_value=None),
    ):
        assert (
            await OrganizationSecretService(AsyncMock()).langfuse_credentials(
                organization_id, uuid4(), base_url="https://tracing.example.test"
            )
            is None
        )


async def test_vault_endpoint_binding_cannot_be_bypassed_by_origin() -> None:
    row = SimpleNamespace(
        kind="http_credential",
        sealed_secret="opaque",
        key_version=1,
        endpoints=["https://other.example.test"],
    )
    value = HttpCredentialSecret(
        username="public", token="secret-test", origins=("https://tracing.example.test",)
    )
    with (
        patch(
            "app.services.organization_secret.organization_secret_repo.get",
            new=AsyncMock(return_value=row),
        ),
        patch("app.services.organization_secret.unseal_kind", return_value=value),
    ):
        assert (
            await OrganizationSecretService(AsyncMock()).langfuse_credentials(
                uuid4(), uuid4(), base_url="https://tracing.example.test"
            )
            is None
        )
