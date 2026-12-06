"""JARVIS PC Intelligence: per-minute PC samples for the trend charts.

Revision ID: 0026
Revises: 0025
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0026'
down_revision: str | None = '0025'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'pc_samples',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('cpu', sa.Float(), nullable=False, server_default='0'),
        sa.Column('mem', sa.Float(), nullable=False, server_default='0'),
        sa.Column('disk', sa.Float(), nullable=True),
        sa.Column('gpu', sa.Float(), nullable=True),
        sa.Column('rx_kbps', sa.Float(), nullable=True),
        sa.Column('tx_kbps', sa.Float(), nullable=True),
        sa.Column('battery', sa.Float(), nullable=True),
        sa.Column('top_app', sa.String(length=120), nullable=False, server_default=''),
    )
    op.create_index('ix_pc_samples_at', 'pc_samples', ['at'])


def downgrade() -> None:
    op.drop_index('ix_pc_samples_at', table_name='pc_samples')
    op.drop_table('pc_samples')
