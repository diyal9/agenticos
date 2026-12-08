"""Bind project node discussions and preserve pre-checklist version approvals."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0402_flow_node_discussions"
down_revision = "0401_project_business_flow"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("deliverable_versions", sa.Column("summary", sa.Text()))
    op.add_column("flow_nodes", sa.Column("conversation_id", postgresql.UUID(as_uuid=True)))
    op.create_foreign_key(
        None, "flow_nodes", "conversations", ["conversation_id"], ["id"], ondelete="SET NULL"
    )
    op.create_unique_constraint(None, "flow_nodes", ["conversation_id"])
    op.add_column(
        "deliverable_versions", sa.Column("source_message_id", postgresql.UUID(as_uuid=True))
    )
    op.create_foreign_key(
        None, "deliverable_versions", "messages", ["source_message_id"], ["id"], ondelete="SET NULL"
    )
    op.add_column(
        "deliverable_versions",
        sa.Column("legacy_whole_node", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.alter_column("deliverable_versions", "legacy_whole_node", server_default=sa.false())


def downgrade() -> None:
    op.drop_column("deliverable_versions", "summary")
    op.drop_column("deliverable_versions", "legacy_whole_node")
    op.drop_column("deliverable_versions", "source_message_id")
    op.drop_column("flow_nodes", "conversation_id")
