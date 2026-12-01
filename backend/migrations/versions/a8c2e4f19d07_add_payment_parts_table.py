"""add_payment_parts_table

Revision ID: a8c2e4f19d07
Revises: f4d1a9c3b812
Create Date: 2026-12-01 18:45:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = 'a8c2e4f19d07'
down_revision: Union[str, Sequence[str], None] = 'f4d1a9c3b812'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create payment_parts table for split payment mode breakdown."""
    op.create_table(
        'payment_parts',
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('payment_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('mode', sa.String(length=30), nullable=False),
        sa.Column('amount', sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column('reference', sa.String(length=100), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.ForeignKeyConstraint(['payment_id'], ['payments.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_payment_parts_id', 'payment_parts', ['id'], unique=False)
    op.create_index('ix_payment_parts_payment_id', 'payment_parts', ['payment_id'], unique=False)


def downgrade() -> None:
    """Drop payment_parts table."""
    op.drop_index('ix_payment_parts_payment_id', table_name='payment_parts')
    op.drop_index('ix_payment_parts_id', table_name='payment_parts')
    op.drop_table('payment_parts')
