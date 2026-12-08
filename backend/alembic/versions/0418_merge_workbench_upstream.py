"""Join the existing Workbench milestone history and upstream member setup.

Both branches are already deployed independently. A merge preserves their
revision identities and applies each branch before accepting the shared head.
"""

revision = "0418_merge_workbench_upstream"
down_revision = ("0403_milestone_executions", "0417_member_setup")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
