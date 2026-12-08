"""A project invitation joins the tenant and grants only the named project."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AlreadyExistsError, BadRequestError
from app.db.models.organization import Invitation, OrganizationMember
from app.db.models.resource_grant import GrantLevel, ResourceGrant
from app.services.invitation import InvitationService
from tests.integration.test_project_repo import _org, _project, _user

pytestmark = [pytest.mark.anyio, pytest.mark.security]


async def _invite(db: AsyncSession, *, org_id, owner_id, project_id, email: str) -> Invitation:
    row = Invitation(
        organization_id=org_id,
        email=email,
        role="member",
        project_id=project_id,
        grant="use",
        invited_by_user_id=owner_id,
        token=uuid4().hex,
        status="pending",
        expires_at=datetime.now(UTC) + timedelta(days=7),
    )
    db.add(row)
    await db.flush()
    return row


async def test_accept_adds_member_and_only_the_named_project_grant(db: AsyncSession) -> None:
    owner, invited = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    project = await _project(db, org, owner, name="Launch", visibility="private")
    other = await _project(db, org, owner, name="Finance", visibility="private")
    invite = await _invite(
        db, org_id=org.id, owner_id=owner.id, project_id=project.id, email=invited.email
    )

    accepted = await InvitationService(db).accept(invite.token, accepting_user_id=invited.id)

    assert accepted.id == invite.id
    assert (
        await db.scalar(
            select(OrganizationMember).where(
                OrganizationMember.organization_id == org.id,
                OrganizationMember.user_id == invited.id,
            )
        )
        is not None
    )
    grants = (
        await db.scalars(
            select(ResourceGrant).where(
                ResourceGrant.organization_id == org.id,
                ResourceGrant.subject_user_id == invited.id,
                ResourceGrant.resource_type == "project",
            )
        )
    ).all()
    assert [(grant.resource_id, grant.level) for grant in grants] == [(project.id, "use")]
    assert all(grant.resource_id != other.id for grant in grants)

    with pytest.raises(AlreadyExistsError) as replay:
        await InvitationService(db).accept(invite.token, accepting_user_id=invited.id)
    assert replay.value.code == "INVITATION_ALREADY_MEMBER"
    assert len(grants) == 1


async def test_existing_organization_member_is_not_invited_again(db: AsyncSession) -> None:
    owner, member = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    db.add(OrganizationMember(organization_id=org.id, user_id=member.id, role="member"))
    await db.flush()
    project = await _project(db, org, owner, name="Launch", visibility="private")

    with pytest.raises(AlreadyExistsError):
        await InvitationService(db).invite(
            org.id,
            member.email,
            "member",
            requester_id=owner.id,
            project_id=project.id,
            grant=GrantLevel.USE,
        )


async def test_deleted_target_refuses_without_creating_membership(db: AsyncSession) -> None:
    owner, invited = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    invite = await _invite(
        db, org_id=org.id, owner_id=owner.id, project_id=uuid4(), email=invited.email
    )

    with pytest.raises(BadRequestError) as refused:
        await InvitationService(db).accept(invite.token, accepting_user_id=invited.id)

    assert refused.value.code == "INVITATION_PROJECT_UNAVAILABLE"
    assert (
        await db.scalar(
            select(OrganizationMember).where(
                OrganizationMember.organization_id == org.id,
                OrganizationMember.user_id == invited.id,
            )
        )
        is None
    )
    assert invite.status == "pending"


async def test_inviter_losing_invite_authority_refuses_without_membership(db: AsyncSession) -> None:
    owner, invited = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    project = await _project(db, org, owner, name="Launch", visibility="private")
    invite = await _invite(
        db, org_id=org.id, owner_id=owner.id, project_id=project.id, email=invited.email
    )
    inviter_membership = await db.scalar(
        select(OrganizationMember).where(
            OrganizationMember.organization_id == org.id,
            OrganizationMember.user_id == owner.id,
        )
    )
    assert inviter_membership is not None
    inviter_membership.role = "member"
    await db.flush()

    with pytest.raises(BadRequestError) as refused:
        await InvitationService(db).accept(invite.token, accepting_user_id=invited.id)

    assert refused.value.code == "INVITATION_PROJECT_UNAVAILABLE"
    assert (
        await db.scalar(
            select(OrganizationMember).where(
                OrganizationMember.organization_id == org.id,
                OrganizationMember.user_id == invited.id,
            )
        )
        is None
    )


async def test_foreign_project_target_refuses_without_membership(db: AsyncSession) -> None:
    owner, invited, other_owner = await _user(db), await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    other_org = await _org(db, owner=other_owner)
    other_project = await _project(db, other_org, other_owner, name="Foreign", visibility="private")
    invite = await _invite(
        db,
        org_id=org.id,
        owner_id=owner.id,
        project_id=other_project.id,
        email=invited.email,
    )

    with pytest.raises(BadRequestError) as refused:
        await InvitationService(db).accept(invite.token, accepting_user_id=invited.id)

    assert refused.value.code == "INVITATION_PROJECT_UNAVAILABLE"
    assert (
        await db.scalar(
            select(OrganizationMember).where(
                OrganizationMember.organization_id == org.id,
                OrganizationMember.user_id == invited.id,
            )
        )
        is None
    )
