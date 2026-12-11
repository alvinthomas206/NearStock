from alembic import op
import sqlalchemy as sa

revision = "0001_business_access"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "businesses",
        sa.Column("id", sa.String(128), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_table(
        "branches",
        sa.Column("business_id", sa.String(128), sa.ForeignKey("businesses.id"), primary_key=True),
        sa.Column("id", sa.String(160), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_table(
        "branch_memberships",
        sa.Column("business_id", sa.String(128), primary_key=True),
        sa.Column("branch_id", sa.String(160), primary_key=True),
        sa.Column("firebase_uid", sa.String(128), primary_key=True),
        sa.Column("role", sa.String(24), nullable=False),
        sa.ForeignKeyConstraint(["business_id", "branch_id"], ["branches.business_id", "branches.id"]),
        sa.CheckConstraint(
            "role IN ('OWNER', 'MANAGER', 'CASHIER', 'ACCOUNTANT', 'INVENTORY_MANAGER')",
            name="valid_branch_role",
        ),
    )
    op.create_index("branch_memberships_user", "branch_memberships", ["firebase_uid"])


def downgrade():
    op.drop_index("branch_memberships_user", table_name="branch_memberships")
    op.drop_table("branch_memberships")
    op.drop_table("branches")
    op.drop_table("businesses")
