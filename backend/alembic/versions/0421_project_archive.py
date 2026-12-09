"""Allow projects to leave the active catalog without altering their history.

Existing projects stay active. The archive timestamp is only a catalog state;
no project, workflow, workspace or approval relationships change.
"""

import sqlalchemy as sa

from alembic import op

revision = "0421_project_archive"
down_revision = "0420_workflow_trace_context"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("projects", sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("projects", "archived_at")
