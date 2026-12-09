"""Creator guided setup (agency brief + publishing policy) and the "Stop all publishing" switch in Social.

Revision ID: 0029
Revises: 0028
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0029'
down_revision: str | None = '0028'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PROFILE_COLUMNS = [
    sa.Column('brand_name', sa.String(length=120), nullable=False, server_default=''),
    sa.Column('platforms', sa.Text(), nullable=False, server_default='[]'),
    sa.Column('content_types', sa.Text(), nullable=False, server_default='[]'),
    sa.Column('visual_style', sa.String(length=20), nullable=False, server_default='both'),
    sa.Column('cadence', sa.Integer(), nullable=False, server_default='3'),
    sa.Column('budget', sa.String(length=40), nullable=False, server_default=''),
    sa.Column('publish_mode', sa.String(length=16), nullable=False, server_default='approve_each'),
    sa.Column('policy', sa.Text(), nullable=False, server_default='{}'),
    sa.Column('setup_done', sa.Boolean(), nullable=False, server_default=sa.false()),
]


def upgrade() -> None:
    with op.batch_alter_table('creator_profiles') as b:
        for c in PROFILE_COLUMNS:
            b.add_column(c)
    with op.batch_alter_table('social_settings') as b:
        b.add_column(sa.Column('publishing_paused', sa.Boolean(), nullable=False, server_default=sa.false()))
        b.add_column(sa.Column('paused_at', sa.DateTime(timezone=True), nullable=True))
        b.add_column(sa.Column('paused_by', sa.String(length=200), nullable=False, server_default=''))


def downgrade() -> None:
    with op.batch_alter_table('social_settings') as b:
        for name in ('paused_by', 'paused_at', 'publishing_paused'):
            b.drop_column(name)
    with op.batch_alter_table('creator_profiles') as b:
        for c in reversed(PROFILE_COLUMNS):
            b.drop_column(c.name)
