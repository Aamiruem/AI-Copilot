"""ULTRON: Forge macros (allow-listed step lists) and the command/activity log.

Revision ID: 0034
Revises: 0033
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0034'
down_revision: str | None = '0033'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True)


def upgrade() -> None:
    op.create_table(
        'ultron_macros',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True), _owner(),
        sa.Column('name', sa.String(length=60), nullable=False),
        sa.Column('trigger', sa.String(length=120), nullable=False),
        sa.Column('steps', sa.Text(), nullable=False),
        sa.Column('runs', sa.Integer(), nullable=False),
        sa.Column('last_run_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_ultron_macros_user_id', 'ultron_macros', ['user_id'])
    op.create_table(
        'ultron_log',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True), _owner(),
        sa.Column('source', sa.String(length=10), nullable=False),
        sa.Column('kind', sa.String(length=20), nullable=False),
        sa.Column('text', sa.String(length=500), nullable=False),
        sa.Column('reply', sa.Text(), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False),
        sa.Column('hud', sa.String(length=12), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_ultron_log_user_id', 'ultron_log', ['user_id'])
    op.create_index('ix_ultron_log_created_at', 'ultron_log', ['created_at'])


def downgrade() -> None:
    op.drop_table('ultron_log')
    op.drop_table('ultron_macros')
