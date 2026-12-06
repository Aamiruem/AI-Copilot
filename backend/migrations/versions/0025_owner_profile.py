"""My public profile: portfolio site + GitHub + LeetCode snapshot, refreshed daily.

Revision ID: 0025
Revises: 0024
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0025'
down_revision: str | None = '0024'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'owner_profiles',
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('site_url', sa.String(length=500), nullable=False, server_default=''),
        sa.Column('github_user', sa.String(length=80), nullable=False, server_default=''),
        sa.Column('leetcode_user', sa.String(length=80), nullable=False, server_default=''),
        sa.Column('daily', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('share_with_jarvis', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('data', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('changes', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('status', sa.String(length=500), nullable=False, server_default=''),
        sa.Column('last_synced', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table('owner_profiles')
