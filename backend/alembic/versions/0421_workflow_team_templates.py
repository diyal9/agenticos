"""Retain versioned team templates as portable definitions, never execution state.

The source workflow is protected from deletion because it remains the template's
authority anchor. Versions keep cleaned snapshots so later source publications
and template updates cannot mutate existing instances or historical definitions.
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0421_workflow_team_templates"
down_revision = "0420_workflow_trace_context"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "workflow_templates",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("organization_id", sa.UUID(), nullable=False),
        sa.Column("source_workflow_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("archived", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("current_version", sa.Integer(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["organization_id", "source_workflow_id"],
            ["workflows.organization_id", "workflows.id"],
            name="workflow_template_source_fkey",
            ondelete="NO ACTION",
            deferrable=True,
            initially="DEFERRED",
        ),
        sa.UniqueConstraint("organization_id", "id", name="uq_workflow_template_org_id"),
    )
    op.create_index(
        "workflow_templates_organization_id_idx", "workflow_templates", ["organization_id"]
    )
    op.create_index(
        "workflow_templates_source_workflow_id_idx", "workflow_templates", ["source_workflow_id"]
    )
    op.create_table(
        "workflow_template_versions",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("organization_id", sa.UUID(), nullable=False),
        sa.Column("template_id", sa.UUID(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("source_version_id", sa.UUID(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("document", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(
            ["organization_id", "template_id"],
            ["workflow_templates.organization_id", "workflow_templates.id"],
            name="workflow_template_version_template_fkey",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("template_id", "version", name="uq_workflow_template_version"),
    )
    op.create_index(
        "workflow_template_versions_organization_id_idx",
        "workflow_template_versions",
        ["organization_id"],
    )
    op.create_index(
        "workflow_template_versions_template_id_idx", "workflow_template_versions", ["template_id"]
    )


def downgrade() -> None:
    op.drop_table("workflow_template_versions")
    op.drop_table("workflow_templates")
