"""add_soft_delete_to_expenses_and_salaries

Revision ID: b1d3f5a7c908
Revises: a8c2e4f19d07
Create Date: 2026-12-12 18:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b1d3f5a7c908'
down_revision: Union[str, Sequence[str], None] = 'a8c2e4f19d07'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add soft-delete columns (is_deleted, deleted_at, deleted_by) to expenses and salary_records."""
    op.execute(sa.text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;"))
    op.execute(sa.text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;"))
    op.execute(sa.text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_expenses_is_deleted ON expenses(is_deleted);"))

    op.execute(sa.text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;"))
    op.execute(sa.text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;"))
    op.execute(sa.text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_salary_records_is_deleted ON salary_records(is_deleted);"))


def downgrade() -> None:
    """Remove soft-delete columns from expenses and salary_records."""
    op.execute(sa.text("DROP INDEX IF EXISTS ix_salary_records_is_deleted;"))
    op.execute(sa.text("ALTER TABLE salary_records DROP COLUMN IF EXISTS deleted_by;"))
    op.execute(sa.text("ALTER TABLE salary_records DROP COLUMN IF EXISTS deleted_at;"))
    op.execute(sa.text("ALTER TABLE salary_records DROP COLUMN IF EXISTS is_deleted;"))

    op.execute(sa.text("DROP INDEX IF EXISTS ix_expenses_is_deleted;"))
    op.execute(sa.text("ALTER TABLE expenses DROP COLUMN IF EXISTS deleted_by;"))
    op.execute(sa.text("ALTER TABLE expenses DROP COLUMN IF EXISTS deleted_at;"))
    op.execute(sa.text("ALTER TABLE expenses DROP COLUMN IF EXISTS is_deleted;"))
