"""Team template routes preserve versions, unresolved bindings and validation."""

from collections.abc import AsyncIterator
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from app.api import deps
from app.core.config import settings
from app.core.permissions import AuthContext
from app.main import app
from app.schemas.workflow import WorkflowRead
from app.schemas.workflow_portable import UnresolvedResource, WorkflowImported
from app.schemas.workflow_template import WorkflowTemplateList, WorkflowTemplateRead

pytestmark = pytest.mark.anyio


@pytest.fixture
async def wired() -> AsyncIterator[tuple[AsyncClient, MagicMock, WorkflowTemplateRead]]:
    ctx = AuthContext(user_id=uuid4(), organization_id=uuid4(), role="owner")
    service = MagicMock()
    row = WorkflowTemplateRead(
        id=uuid4(),
        name="Starter",
        source_workflow_id=uuid4(),
        current_version=1,
        archived=False,
        can_edit=True,
        versions=[],
    )
    service.list = AsyncMock(return_value=WorkflowTemplateList(items=[row], total=1))
    service.create = AsyncMock(return_value=row)
    service.append_version = AsyncMock(return_value=row)
    service.update = AsyncMock(return_value=row)
    service.instantiate = AsyncMock(
        return_value=WorkflowImported(
            workflow=WorkflowRead(
                id=uuid4(),
                slug="instance",
                name="Instance",
                status="draft",
                visibility="private",
                draft_revision=1,
            ),
            unresolved=[
                UnresolvedResource(
                    node_id=uuid4(), step="Send report", field="auth.secret_id", kind="secret"
                )
            ],
        )
    )
    app.dependency_overrides[deps.get_workflow_template_service] = lambda: service
    app.dependency_overrides[deps.get_auth_context] = lambda: ctx
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client, service, row
    app.dependency_overrides.clear()


async def test_template_routes_return_explicit_versions_and_unresolved_instance_bindings(
    wired,
) -> None:
    client, service, row = wired
    root = f"{settings.API_V1_STR}/workflow-templates"
    listed = await client.get(root, params={"include_archived": "true"})
    assert listed.status_code == 200 and listed.json()["total"] == 1
    assert service.list.await_args.kwargs == {"include_archived": True}
    created = await client.post(
        root, json={"workflow_id": str(row.source_workflow_id), "name": "Shared"}
    )
    assert created.status_code == 201 and service.create.await_args.args[1].name == "Shared"
    appended = await client.post(
        f"{root}/{row.id}/versions", json={"expected_version": 1, "note": "v2"}
    )
    assert appended.status_code == 201
    assert service.append_version.await_args.args[2].expected_version == 1
    archived = await client.patch(f"{root}/{row.id}", json={"archived": True})
    assert archived.status_code == 200 and service.update.await_args.args[2].archived
    instance = await client.post(
        f"{root}/{row.id}/instantiate", json={"version": 1, "name": "Instance"}
    )
    assert instance.status_code == 201
    assert instance.json()["workflow"]["status"] == "draft"
    assert instance.json()["unresolved"][0]["field"] == "auth.secret_id"
    assert service.instantiate.await_args.args[2].version == 1


async def test_unknown_fields_and_nonpositive_version_are_refused_before_the_service(wired) -> None:
    client, service, row = wired
    root = f"{settings.API_V1_STR}/workflow-templates/{row.id}"
    invalid = await client.post(f"{root}/instantiate", json={"version": 0, "name": "Instance"})
    assert invalid.status_code == 422
    forbidden = await client.post(
        f"{root}/versions", json={"expected_version": 1, "source_version_id": str(uuid4())}
    )
    assert forbidden.status_code == 422
    service.instantiate.assert_not_awaited()
    service.append_version.assert_not_awaited()
