"""Creator Studio: channel profile, opportunity reports and content packages.

Revision ID: 0027
Revises: 0026
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0027'
down_revision: str | None = '0026'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True)


def upgrade() -> None:
    op.create_table(
        'creator_profiles',
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('niche', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('audience', sa.String(length=500), nullable=False, server_default=''),
        sa.Column('pillars', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('channel_url', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('language', sa.String(length=10), nullable=False, server_default='en'),
        sa.Column('region', sa.String(length=4), nullable=False, server_default='IN'),
        sa.Column('tone', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('address_as', sa.String(length=40), nullable=False, server_default='Sir'),
        sa.Column('voice', sa.String(length=30), nullable=False, server_default='professional'),
        sa.Column('daily', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('last_report_day', sa.String(length=10), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        'creator_reports',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('niche', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('opportunities', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('text', sa.Text(), nullable=False, server_default=''),
        sa.Column('notes', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('signals', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('origin', sa.String(length=12), nullable=False, server_default='manual'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_creator_reports_user_id', 'creator_reports', ['user_id'])
    op.create_index('ix_creator_reports_created_at', 'creator_reports', ['created_at'])
    op.create_table(
        'creator_packages',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('topic', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('opportunity', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('status', sa.String(length=16), nullable=False, server_default='draft'),
        sa.Column('content', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('sources', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('checks', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('model', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('voice_file', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('subtitles', sa.Text(), nullable=False, server_default=''),
        sa.Column('voice_seconds', sa.Float(), nullable=True),
        sa.Column('thumbnail_media_id', sa.String(length=36), sa.ForeignKey('social_media.id', ondelete='SET NULL'),
                  nullable=True),
        sa.Column('post_ids', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_creator_packages_user_id', 'creator_packages', ['user_id'])
    op.create_index('ix_creator_packages_status', 'creator_packages', ['status'])
    op.create_index('ix_creator_packages_created_at', 'creator_packages', ['created_at'])


def downgrade() -> None:
    for name, cols in (('creator_packages', ('created_at', 'status', 'user_id')),
                       ('creator_reports', ('created_at', 'user_id'))):
        for c in cols:
            op.drop_index(f'ix_{name}_{c}', table_name=name)
        op.drop_table(name)
    op.drop_table('creator_profiles')
