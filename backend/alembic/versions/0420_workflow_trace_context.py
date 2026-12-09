"""Preserve the real admission span across durable workflow dispatches."""

import sqlalchemy as sa

from alembic import op

revision = "0420_workflow_trace_context"
down_revision = "0419_project_invitations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("workflow_runs", sa.Column("tracing_context", sa.String(55), nullable=True))
    op.add_column("agent_runs", sa.Column("trace_provider", sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column("workflow_runs", "tracing_context")
    op.drop_column("agent_runs", "trace_provider")
