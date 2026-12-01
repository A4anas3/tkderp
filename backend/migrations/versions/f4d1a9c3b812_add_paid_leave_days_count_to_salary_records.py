"""add_paid_leave_days_count_to_salary_records

Revision ID: f4d1a9c3b812
Revises: c3f8a1b2e904
Create Date: 2026-12-01 18:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f4d1a9c3b812'
down_revision: Union[str, Sequence[str], None] = 'c3f8a1b2e904'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add nullable paid_leave_days_count column to salary_records table."""
    op.add_column('salary_records', sa.Column('paid_leave_days_count', sa.Integer(), nullable=True))


def downgrade() -> None:
    """Drop paid_leave_days_count column from salary_records table."""
    op.drop_column('salary_records', 'paid_leave_days_count')
