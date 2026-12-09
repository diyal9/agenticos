"""The launcher shows a workflow's project only when both ends of its link are visible."""

from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import deps
from app.core.permissions import ROLE_PERMS, AuthContext, OrgRoleName, Perm, Scope
from app.db.models.project_resource import ProjectResource
from app.db.models.resource_grant import ResourceGrant
from app.db.models.workflow import Workflow
from app.main import app
from app.services.project_resources import ProjectResourceService
from tests.integration.test_project_repo import _org, _project, _user

pytestmark = [pytest.mark.anyio, pytest.mark.security]


async def test_launch_catalog_checks_both_ends_and_keeps_each_visible_project_link(
    db: AsyncSession, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, reader = await _user(db), await _user(db)
    org, other = await _org(db, owner=owner), await _org(db, owner=owner)
    first = await _project(db, org, owner, name="A", visibility="org")
    second = await _project(db, org, owner, name="B", visibility="private")
    hidden = await _project(db, org, owner, name="C", visibility="private")
    foreign = await _project(db, other, owner, name="Foreign", visibility="org")
    workflow = Workflow(
        id=uuid4(),
        organization_id=org.id,
        owner_user_id=owner.id,
        name="Run",
        slug="run",
        visibility="private",
    )
    hidden_workflow = Workflow(
        id=uuid4(),
        organization_id=org.id,
        owner_user_id=owner.id,
        name="Hidden",
        slug="hidden",
        visibility="private",
    )
    foreign_workflow = Workflow(
        id=uuid4(),
        organization_id=other.id,
        owner_user_id=owner.id,
        name="Foreign",
        slug="foreign",
        visibility="org",
    )
    db.add_all([workflow, hidden_workflow, foreign_workflow])
    await db.flush()
    db.add_all(
        [
            ProjectResource(project_id=first.id, workflow_id=workflow.id, is_entrypoint=True),
            ProjectResource(project_id=second.id, workflow_id=workflow.id),
            ProjectResource(project_id=hidden.id, workflow_id=workflow.id),
            ProjectResource(project_id=first.id, workflow_id=hidden_workflow.id),
            ProjectResource(project_id=first.id, workflow_id=foreign_workflow.id),
            ProjectResource(project_id=foreign.id, workflow_id=workflow.id),
            ResourceGrant(
                organization_id=org.id,
                subject_user_id=reader.id,
                resource_type="project",
                resource_id=second.id,
                level="read",
            ),
        ]
    )
    await db.flush()
    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role=OrgRoleName.MEMBER)
    monkeypatch.setitem(app.dependency_overrides, deps.get_auth_context, lambda: ctx)
    service = ProjectResourceService(db)
    monkeypatch.setitem(
        app.dependency_overrides, deps.get_project_resource_service, lambda: service
    )

    url = "/api/v1/workflows/launch-catalog"
    response = await client.get(url)
    assert response.status_code == 200
    assert response.json() == {"bindings": []}

    db.add(
        ResourceGrant(
            organization_id=org.id,
            subject_user_id=reader.id,
            resource_type="workflow",
            resource_id=workflow.id,
            level="read",
        )
    )
    await db.flush()
    expected = [
        {
            "workflow_id": str(workflow.id),
            "project_id": str(first.id),
            "project_name": "A",
            "is_entrypoint": True,
        },
        {
            "workflow_id": str(workflow.id),
            "project_id": str(second.id),
            "project_name": "B",
            "is_entrypoint": False,
        },
    ]
    response = await client.get(url)
    assert response.status_code == 200
    assert response.json() == {"bindings": expected}

    # A project grant still admits its link when the role has no project scope.
    monkeypatch.setitem(ROLE_PERMS, "workflow_reader", {Perm.WORKFLOWS_VIEW: Scope.SHARED})
    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role="workflow_reader")
    response = await client.get(url)
    assert response.status_code == 200
    assert response.json() == {"bindings": expected[1:]}

    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role="")
    assert (await client.get(url)).status_code == 403
