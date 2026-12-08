"""Store provider execution receipts on each business milestone."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0403_milestone_executions"
down_revision = "0402_flow_node_discussions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "flow_nodes",
        sa.Column("executions", postgresql.JSONB(), nullable=False, server_default="[]"),
    )


def downgrade() -> None:
    op.drop_column("flow_nodes", "executions")
