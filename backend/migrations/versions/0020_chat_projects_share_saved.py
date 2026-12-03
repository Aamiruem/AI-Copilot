"""AI Chat: projects, read-only share links and saved responses.

Revision ID: 0020
Revises: 0019
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0020'
down_revision: str | None = '0019'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('conversations') as batch:
        batch.add_column(sa.Column('project', sa.String(length=80), nullable=True))
        batch.add_column(sa.Column('share_token', sa.String(length=64), nullable=True))
        batch.add_column(sa.Column('shared_at', sa.DateTime(timezone=True), nullable=True))
        batch.create_index('ix_conversations_project', ['project'])
        batch.create_index('ix_conversations_share_token', ['share_token'], unique=True)
    op.create_table(
        'saved_responses',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True),
        sa.Column('message_id', sa.String(length=36), nullable=True),
        sa.Column('conversation_id', sa.String(length=36), nullable=True),
        sa.Column('title', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('agent', sa.String(length=50), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('user_id', 'message_id', name='uq_saved_user_message'),
    )
    op.create_index('ix_saved_responses_user_id', 'saved_responses', ['user_id'])
    op.create_index('ix_saved_responses_created_at', 'saved_responses', ['created_at'])


def downgrade() -> None:
    op.drop_index('ix_saved_responses_created_at', table_name='saved_responses')
    op.drop_index('ix_saved_responses_user_id', table_name='saved_responses')
    op.drop_table('saved_responses')
    with op.batch_alter_table('conversations') as batch:
        batch.drop_index('ix_conversations_share_token')
        batch.drop_index('ix_conversations_project')
        batch.drop_column('shared_at')
        batch.drop_column('share_token')
        batch.drop_column('project')
