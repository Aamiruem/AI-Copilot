"""Creator Studio pipeline: identity fields, per-package language, pipeline stage, quality report, videos and
versioned approvals.

Revision ID: 0028
Revises: 0027
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0028'
down_revision: str | None = '0027'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PACKAGE_COLUMNS = [
    sa.Column('language', sa.String(length=10), nullable=False, server_default='en'),
    sa.Column('full', sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column('instructions', sa.Text(), nullable=False, server_default=''),
    sa.Column('stage', sa.String(length=24), nullable=False, server_default='waiting_for_approval'),
    sa.Column('stage_log', sa.Text(), nullable=False, server_default='[]'),
    sa.Column('error', sa.Text(), nullable=False, server_default=''),
    sa.Column('resume_from', sa.String(length=24), nullable=False, server_default=''),
    sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
    sa.Column('quality', sa.Text(), nullable=False, server_default='{}'),
    sa.Column('videos', sa.Text(), nullable=False, server_default='{}'),
    sa.Column('short_voice_file', sa.String(length=120), nullable=False, server_default=''),
    sa.Column('short_subtitles', sa.Text(), nullable=False, server_default=''),
]


def upgrade() -> None:
    with op.batch_alter_table('creator_profiles') as b:
        b.add_column(sa.Column('instagram_niche', sa.String(length=300), nullable=False, server_default=''))
        b.add_column(sa.Column('brand_style', sa.String(length=300), nullable=False, server_default=''))
    with op.batch_alter_table('creator_packages') as b:
        for c in PACKAGE_COLUMNS:
            b.add_column(c)
        b.create_index('ix_creator_packages_stage', ['stage'])
    op.execute("UPDATE creator_packages SET stage = 'approved' WHERE status = 'approved'")
    op.create_table(
        'creator_approvals',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('package_id', sa.String(length=36), sa.ForeignKey('creator_packages.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('content_hash', sa.String(length=64), nullable=False, server_default=''),
        sa.Column('platforms', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('decision', sa.String(length=12), nullable=False, server_default='approved'),
        sa.Column('reason', sa.Text(), nullable=False, server_default=''),
        sa.Column('post_ids', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('actor', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    for c in ('package_id', 'user_id', 'created_at'):
        op.create_index(f'ix_creator_approvals_{c}', 'creator_approvals', [c])


def downgrade() -> None:
    for c in ('package_id', 'user_id', 'created_at'):
        op.drop_index(f'ix_creator_approvals_{c}', table_name='creator_approvals')
    op.drop_table('creator_approvals')
    with op.batch_alter_table('creator_packages') as b:
        b.drop_index('ix_creator_packages_stage')
        for c in reversed(PACKAGE_COLUMNS):
            b.drop_column(c.name)
    with op.batch_alter_table('creator_profiles') as b:
        b.drop_column('brand_style')
        b.drop_column('instagram_niche')
