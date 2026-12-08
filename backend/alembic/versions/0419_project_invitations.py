"""Keep a project's target and grant on an addressed organization invitation.

The project ID deliberately has no foreign key. Deleting a project must leave
the invitation's original intent intact so acceptance refuses rather than
silently admitting someone to the organization without the promised project.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0419_project_invitations"
down_revision: str | None = "0418_merge_workbench_upstream"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("invitations", sa.Column("project_id", postgresql.UUID(as_uuid=True)))
    op.add_column("invitations", sa.Column("grant", sa.String(length=16)))
    op.create_check_constraint(
        "ck_invitation_project_grant",
        "invitations",
        '(project_id IS NULL AND "grant" IS NULL) OR '
        "(project_id IS NOT NULL AND \"grant\" IN ('read', 'use', 'edit'))",
    )


def downgrade() -> None:
    op.drop_constraint("ck_invitation_project_grant", "invitations", type_="check")
    op.drop_column("invitations", "grant")
    op.drop_column("invitations", "project_id")
