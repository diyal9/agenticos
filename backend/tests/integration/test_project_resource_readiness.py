"""Project membership and linked-resource access are checked independently."""

from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AuthorizationError, NotFoundError
from app.core.permissions import AuthContext
from app.db.models.agent import Agent, AgentVersion
from app.db.models.organization import OrganizationMember
from app.db.models.organization_assistant import OrganizationAssistant
from app.db.models.project_resource import ProjectResourceKind
from app.db.models.resource_grant import GrantLevel
from app.db.models.workflow import Workflow, WorkflowVersion
from app.repositories import project_resource as project_resource_repo
from app.repositories import resource_grant as grant_repo
from app.services.project_resources import ProjectResourceService
from tests.integration.test_project_repo import _org, _project, _user

pytestmark = [pytest.mark.anyio, pytest.mark.security]


async def test_named_member_needs_explicit_resource_grants(db: AsyncSession) -> None:
    owner, member = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    db.add(OrganizationMember(organization_id=org.id, user_id=member.id, role="member"))
    project = await _project(db, org, owner, name="Launch", visibility="private")
    agent = Agent(
        id=uuid4(),
        organization_id=org.id,
        owner_user_id=owner.id,
        name="Helper",
        slug=f"helper-{uuid4().hex[:8]}",
        visibility="private",
        draft_spec={},
    )
    workflow = Workflow(
        id=uuid4(),
        organization_id=org.id,
        owner_user_id=owner.id,
        name="Main",
        slug=f"main-{uuid4().hex[:8]}",
        visibility="private",
    )
    db.add_all([agent, workflow])
    await db.flush()
    agent_version = AgentVersion(
        id=uuid4(), organization_id=org.id, agent_id=agent.id, version=1, spec={}
    )
    workflow_version = WorkflowVersion(
        id=uuid4(), organization_id=org.id, workflow_id=workflow.id, version=1, graph={}
    )
    db.add_all([agent_version, workflow_version])
    await db.flush()
    agent.status = workflow.status = "published"
    agent.current_version_id = agent_version.id
    workflow.current_version_id = workflow_version.id
    project.default_agent_id = agent.id
    await db.flush()
    await project_resource_repo.add(
        db,
        project_id=project.id,
        kind=ProjectResourceKind.WORKFLOW,
        resource_id=workflow.id,
    )
    await project_resource_repo.set_entrypoint(db, project_id=project.id, workflow_id=workflow.id)
    await grant_repo.upsert(
        db,
        organization_id=org.id,
        subject_user_id=member.id,
        resource_type="project",
        resource_id=project.id,
        level=GrantLevel.USE,
    )
    service = ProjectResourceService(db)
    caller = AuthContext(user_id=owner.id, organization_id=org.id, role="owner")

    before = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert before.project.can_use is True
    assert before.default_agent is not None
    assert before.default_agent.status == "missing_resource_view"
    assert before.entrypoint_workflow is not None
    assert before.entrypoint_workflow.status == "missing_resource_view"
    member_caller = AuthContext(user_id=member.id, organization_id=org.id, role="member")
    with pytest.raises(AuthorizationError):
        await service.readiness(member_caller, project.id, user_ids=[owner.id])

    await grant_repo.upsert(
        db,
        organization_id=org.id,
        subject_user_id=member.id,
        resource_type="agent",
        resource_id=agent.id,
        level=GrantLevel.USE_ONLY,
    )
    await grant_repo.upsert(
        db,
        organization_id=org.id,
        subject_user_id=member.id,
        resource_type="workflow",
        resource_id=workflow.id,
        level=GrantLevel.USE,
    )
    after = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert after.default_agent is not None
    assert after.default_agent.can_use is True
    assert after.default_agent.can_view is False
    assert after.default_agent.status == "ready"
    assert after.entrypoint_workflow is not None
    assert after.entrypoint_workflow.status == "ready"

    await grant_repo.upsert(
        db,
        organization_id=org.id,
        subject_user_id=member.id,
        resource_type="project",
        resource_id=project.id,
        level=GrantLevel.READ,
    )
    read_only = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert read_only.project.can_use is False
    assert read_only.default_agent is not None
    assert read_only.default_agent.status == "missing_project_use"

    agent.status = "archived"
    workflow.status = "archived"
    await db.flush()
    stopped = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert stopped.default_agent is not None
    assert stopped.default_agent.status == "unavailable"
    assert stopped.default_agent.can_use is False
    assert stopped.entrypoint_workflow is not None
    assert stopped.entrypoint_workflow.status == "unavailable"
    assert stopped.entrypoint_workflow.can_use is False

    agent.status = workflow.status = "draft"
    await db.flush()
    draft = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert draft.default_agent is not None
    assert draft.default_agent.status == "unavailable"
    assert draft.entrypoint_workflow is not None
    assert draft.entrypoint_workflow.status == "unavailable"

    agent.status = workflow.status = "published"
    agent.current_version_id = None
    workflow.current_version_id = None
    await db.flush()
    unpublished = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert unpublished.default_agent is not None
    assert unpublished.default_agent.status == "unavailable"
    assert unpublished.entrypoint_workflow is not None
    assert unpublished.entrypoint_workflow.status == "unavailable"

    agent.current_version_id = uuid4()
    workflow.current_version_id = uuid4()
    await db.flush()
    missing_version = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert missing_version.default_agent is not None
    assert missing_version.default_agent.status == "unavailable"
    assert missing_version.entrypoint_workflow is not None
    assert missing_version.entrypoint_workflow.status == "unavailable"

    agent.current_version_id = agent_version.id
    workflow.current_version_id = workflow_version.id
    db.add(OrganizationAssistant(organization_id=org.id, agent_id=agent.id, enabled=False))
    await db.flush()
    switched_off = (await service.readiness(caller, project.id, user_ids=[member.id])).items[0]
    assert switched_off.default_agent is not None
    assert switched_off.default_agent.status == "unavailable"
    assert switched_off.entrypoint_workflow is not None
    assert switched_off.entrypoint_workflow.status == "missing_project_use"


async def test_hidden_default_agent_does_not_expose_identifier(db: AsyncSession) -> None:
    admin, editor, owner = await _user(db), await _user(db), await _user(db)
    org = await _org(db, owner=admin)
    db.add_all(
        [
            OrganizationMember(organization_id=org.id, user_id=editor.id, role="member"),
            OrganizationMember(organization_id=org.id, user_id=owner.id, role="member"),
        ]
    )
    project = await _project(db, org, editor, name="Shared", visibility="private")
    hidden = Agent(
        id=uuid4(),
        organization_id=org.id,
        owner_user_id=owner.id,
        name="Private",
        slug=f"private-{uuid4().hex[:8]}",
        visibility="private",
        draft_spec={},
    )
    db.add(hidden)
    await db.flush()
    project.default_agent_id = hidden.id
    await db.flush()
    caller = AuthContext(user_id=editor.id, organization_id=org.id, role="member")

    result = (await ProjectResourceService(db).readiness(caller, project.id, user_ids=[])).items[0]

    assert result.default_agent is not None
    assert result.default_agent.status == "unavailable"
    assert result.default_agent.resource_id is None


async def test_outside_member_cannot_be_probed(db: AsyncSession) -> None:
    owner, outsider = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    project = await _project(db, org, owner, name="Shared", visibility="org")
    caller = AuthContext(user_id=owner.id, organization_id=org.id, role="owner")

    with pytest.raises(NotFoundError):
        await ProjectResourceService(db).readiness(caller, project.id, user_ids=[outsider.id])
