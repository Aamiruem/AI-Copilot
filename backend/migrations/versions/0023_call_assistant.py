"""AI call assistant: instructions/config, human agents, post-call follow-ups, call screening + recording fields.

Revision ID: 0023
Revises: 0022
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0023'
down_revision: str | None = '0022'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CALL_COLUMNS = [
    sa.Column('category', sa.String(length=20), nullable=False, server_default=''),
    sa.Column('urgency', sa.String(length=10), nullable=False, server_default='normal'),
    sa.Column('intent', sa.String(length=160), nullable=False, server_default=''),
    sa.Column('sentiment', sa.String(length=12), nullable=False, server_default=''),
    sa.Column('routing', sa.String(length=20), nullable=False, server_default=''),
    sa.Column('summary_data', sa.Text(), nullable=False, server_default=''),
    sa.Column('recording_sid', sa.String(length=64), nullable=False, server_default=''),
    sa.Column('recording_status', sa.String(length=16), nullable=False, server_default=''),
    sa.Column('recording_seconds', sa.Integer(), nullable=True),
    sa.Column('recording_url', sa.String(length=400), nullable=False, server_default=''),
    sa.Column('voicemail', sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column('read_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('archived', sa.Boolean(), nullable=False, server_default=sa.false()),
]


def upgrade() -> None:
    with op.batch_alter_table('support_calls') as batch:
        for col in CALL_COLUMNS:
            batch.add_column(col.copy())
    op.create_index('ix_support_calls_category', 'support_calls', ['category'])
    op.create_index('ix_support_calls_archived', 'support_calls', ['archived'])

    op.create_table(
        'call_assistant_config',
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('enabled', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('assistant_name', sa.String(length=60), nullable=False, server_default='Autopilot'),
        sa.Column('greeting', sa.Text(), nullable=False, server_default=''),
        sa.Column('personality', sa.String(length=30), nullable=False, server_default='professional'),
        sa.Column('speaking_style', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('voice_gender', sa.String(length=8), nullable=False, server_default='female'),
        sa.Column('speaking_rate', sa.Integer(), nullable=False, server_default='100'),
        sa.Column('business_info', sa.Text(), nullable=False, server_default=''),
        sa.Column('faqs', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('instructions', sa.Text(), nullable=False, server_default=''),
        sa.Column('restricted_topics', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('working_days', sa.String(length=40), nullable=False, server_default='[0,1,2,3,4,5]'),
        sa.Column('hours_start', sa.String(length=5), nullable=False, server_default='00:00'),
        sa.Column('hours_end', sa.String(length=5), nullable=False, server_default='23:59'),
        sa.Column('after_hours', sa.String(length=12), nullable=False, server_default='ai'),
        sa.Column('forward_number', sa.String(length=20), nullable=False, server_default=''),
        sa.Column('screening_rules', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('blocked_numbers', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('vip_numbers', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('recording_enabled', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('recording_retention_days', sa.Integer(), nullable=False, server_default='30'),
        sa.Column('transcript_retention_days', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('auto_ticket', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('approve_external', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('closing_line', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        'support_agents',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('phone', sa.String(length=20), nullable=False, server_default=''),
        sa.Column('email', sa.String(length=320), nullable=False, server_default=''),
        sa.Column('department', sa.String(length=30), nullable=False, server_default='support'),
        sa.Column('languages', sa.String(length=120), nullable=False, server_default='["en", "hi"]'),
        sa.Column('priority', sa.Integer(), nullable=False, server_default='5'),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='available'),
        sa.Column('notes', sa.Text(), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_support_agents_user_id', 'support_agents', ['user_id'])
    op.create_index('ix_support_agents_status', 'support_agents', ['status'])
    op.create_table(
        'call_followups',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True),
        sa.Column('call_id', sa.String(length=36), nullable=False),
        sa.Column('kind', sa.String(length=20), nullable=False),
        sa.Column('title', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('payload', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('status', sa.String(length=12), nullable=False, server_default='proposed'),
        sa.Column('needs_approval', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('result', sa.Text(), nullable=False, server_default=''),
        sa.Column('decided_by', sa.String(length=320), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_call_followups_user_id', 'call_followups', ['user_id'])
    op.create_index('ix_call_followups_call_id', 'call_followups', ['call_id'])
    op.create_index('ix_call_followups_status', 'call_followups', ['status'])
    op.create_index('ix_call_followups_created_at', 'call_followups', ['created_at'])


def downgrade() -> None:
    op.drop_table('call_followups')
    op.drop_table('support_agents')
    op.drop_table('call_assistant_config')
    op.drop_index('ix_support_calls_archived', table_name='support_calls')
    op.drop_index('ix_support_calls_category', table_name='support_calls')
    with op.batch_alter_table('support_calls') as batch:
        for col in reversed(CALL_COLUMNS):
            batch.drop_column(col.name)
