"""Keep a project's task chat stable and retain each explicit workflow round.

The existing task record and routine conversation binding remain authoritative.
These nullable links leave older tasks intact and are populated only on demand.
"""

import sqlalchemy as sa

from alembic import op

revision = "0423_project_task_workspaces"
down_revision = "0422_workflow_team_templates"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "task_links",
        sa.Column("workspace_conversation_id", sa.UUID(), nullable=True),
    )
    op.add_column(
        "task_links",
        sa.Column("source_conversation_id", sa.UUID(), nullable=True),
    )
    op.create_foreign_key(
        "task_links_workspace_conversation_id_fkey",
        "task_links",
        "conversations",
        ["workspace_conversation_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "task_links_source_conversation_id_fkey",
        "task_links",
        "conversations",
        ["source_conversation_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_unique_constraint(
        "task_links_workspace_conversation_id_key", "task_links", ["workspace_conversation_id"]
    )
    op.create_table(
        "task_workflow_run_links",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("organization_id", sa.UUID(), nullable=False),
        sa.Column("task_record_id", sa.UUID(), nullable=False),
        sa.Column("workflow_run_id", sa.UUID(), nullable=False),
        sa.Column("client_request_id", sa.String(length=128), nullable=False),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column("task_revision", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["task_record_id"], ["virtual_table_records.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["workflow_run_id"], ["workflow_runs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("workflow_run_id", name="task_workflow_run_links_workflow_run_id_key"),
        sa.UniqueConstraint(
            "organization_id",
            "task_record_id",
            "client_request_id",
            name="uq_task_workflow_run_request",
        ),
    )
    op.create_index(
        "task_workflow_run_links_organization_id_idx",
        "task_workflow_run_links",
        ["organization_id"],
        unique=False,
    )
    op.create_index(
        "task_workflow_run_links_task_record_id_idx",
        "task_workflow_run_links",
        ["task_record_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "task_workflow_run_links_task_record_id_idx", table_name="task_workflow_run_links"
    )
    op.drop_index(
        "task_workflow_run_links_organization_id_idx", table_name="task_workflow_run_links"
    )
    op.drop_table("task_workflow_run_links")
    op.drop_constraint("task_links_workspace_conversation_id_key", "task_links", type_="unique")
    op.drop_constraint("task_links_source_conversation_id_fkey", "task_links", type_="foreignkey")
    op.drop_constraint(
        "task_links_workspace_conversation_id_fkey", "task_links", type_="foreignkey"
    )
    op.drop_column("task_links", "source_conversation_id")
    op.drop_column("task_links", "workspace_conversation_id")
