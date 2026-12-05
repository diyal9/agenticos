"""Persist a project's opt-in business milestones and versioned review evidence.

The tables are separate from native Workflow execution graphs: they record which
business input and candidate version was handed to the next team. This revision
creates no flow for existing projects; a project owner opts in explicitly.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0401_project_business_flow"
down_revision: str | None = "0400_sync_manual_schedule"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "project_flows",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("template_key", sa.String(length=64), nullable=False),
        sa.Column("template_version", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", name="uq_project_flows_project_id"),
    )
    op.create_index("project_flows_organization_id_idx", "project_flows", ["organization_id"])
    op.create_table(
        "flow_nodes",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("flow_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("required_inputs", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("owner_user_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("revision >= 0", name="flow_nodes_ck_flow_nodes_revision_check"),
        sa.ForeignKeyConstraint(["flow_id"], ["project_flows.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["owner_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("flow_id", "key", name="uq_flow_nodes_flow_key"),
    )
    op.create_index("flow_nodes_flow_id_idx", "flow_nodes", ["flow_id"])
    op.create_index("flow_nodes_organization_id_idx", "flow_nodes", ["organization_id"])
    op.create_table(
        "deliverable_versions",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("node_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("kind", sa.String(length=64), nullable=False),
        sa.Column("version", sa.String(length=80), nullable=False),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("reference_url", sa.String(length=2048), nullable=True),
        sa.Column("external_task_id", sa.String(length=200), nullable=True),
        sa.Column("input_versions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("created_by_user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["node_id"], ["flow_nodes.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "node_id", "kind", "version", name="uq_deliverable_versions_node_kind_version"
        ),
    )
    op.create_index("deliverable_versions_node_id_idx", "deliverable_versions", ["node_id"])
    op.create_index(
        "deliverable_versions_organization_id_idx", "deliverable_versions", ["organization_id"]
    )
    op.create_table(
        "review_decisions",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("deliverable_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("dimension", sa.String(length=64), nullable=False),
        sa.Column("verdict", sa.String(length=16), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("reviewer_user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "verdict IN ('accepted', 'returned')",
            name="review_decisions_ck_review_decisions_verdict_check",
        ),
        sa.ForeignKeyConstraint(
            ["deliverable_id"], ["deliverable_versions.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["reviewer_user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "deliverable_id", "dimension", name="uq_review_decisions_deliverable_dimension"
        ),
    )
    op.create_index("review_decisions_organization_id_idx", "review_decisions", ["organization_id"])


def downgrade() -> None:
    op.drop_index("review_decisions_organization_id_idx", table_name="review_decisions")
    op.drop_table("review_decisions")
    op.drop_index("deliverable_versions_organization_id_idx", table_name="deliverable_versions")
    op.drop_index("deliverable_versions_node_id_idx", table_name="deliverable_versions")
    op.drop_table("deliverable_versions")
    op.drop_index("flow_nodes_organization_id_idx", table_name="flow_nodes")
    op.drop_index("flow_nodes_flow_id_idx", table_name="flow_nodes")
    op.drop_table("flow_nodes")
    op.drop_index("project_flows_organization_id_idx", table_name="project_flows")
    op.drop_table("project_flows")
