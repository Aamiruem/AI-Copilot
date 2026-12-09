"""CRM: WhatsApp conversations and messages, deals pipeline, tasks, recommendations, settings; lead source/owner;
ticket SLA fields.

Revision ID: 0030
Revises: 0029
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0030'
down_revision: str | None = '0029'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True)


def upgrade() -> None:
    with op.batch_alter_table('support_issues') as b:
        b.add_column(sa.Column('sla_due_at', sa.DateTime(timezone=True), nullable=True))
        b.add_column(sa.Column('first_response_at', sa.DateTime(timezone=True), nullable=True))
        b.add_column(sa.Column('sla_breached', sa.Boolean(), nullable=False, server_default=sa.false()))
        b.create_index('ix_support_issues_sla_due_at', ['sla_due_at'])
    with op.batch_alter_table('call_leads') as b:
        b.add_column(sa.Column('source', sa.String(length=20), nullable=False, server_default='call'))
        b.add_column(sa.Column('owner', sa.String(length=160), nullable=False, server_default=''))

    op.create_table(
        'crm_settings',
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('auto_reply', sa.String(length=10), nullable=False, server_default='draft'),
        sa.Column('min_confidence', sa.Float(), nullable=False, server_default='0.75'),
        sa.Column('greeting', sa.Text(), nullable=False, server_default=''),
        sa.Column('away_message', sa.Text(), nullable=False, server_default=''),
        sa.Column('business_hours', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('utc_offset_minutes', sa.Integer(), nullable=False, server_default='330'),
        sa.Column('sla_hours', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('follow_up_hours', sa.Integer(), nullable=False, server_default='24'),
        sa.Column('wa_phone_number_id', sa.String(length=40), nullable=False, server_default=''),
        sa.Column('last_summary_day', sa.String(length=10), nullable=False, server_default=''),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_crm_settings_wa_phone_number_id', 'crm_settings', ['wa_phone_number_id'])

    op.create_table(
        'crm_conversations',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('customer_id', sa.String(length=36), sa.ForeignKey('support_customers.id', ondelete='SET NULL'),
                  nullable=True),
        sa.Column('channel', sa.String(length=12), nullable=False, server_default='whatsapp'),
        sa.Column('contact', sa.String(length=32), nullable=False, server_default=''),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='open'),
        sa.Column('mode', sa.String(length=8), nullable=False, server_default='ai'),
        sa.Column('assignee', sa.String(length=160), nullable=False, server_default=''),
        sa.Column('intent', sa.String(length=30), nullable=False, server_default=''),
        sa.Column('sentiment', sa.String(length=12), nullable=False, server_default='neutral'),
        sa.Column('priority', sa.String(length=10), nullable=False, server_default='medium'),
        sa.Column('unread', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('last_inbound_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('last_message_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('away_sent_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    for c in ('user_id', 'customer_id', 'contact', 'status', 'last_message_at'):
        op.create_index(f'ix_crm_conversations_{c}', 'crm_conversations', [c])

    op.create_table(
        'crm_messages',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('conversation_id', sa.String(length=36),
                  sa.ForeignKey('crm_conversations.id', ondelete='CASCADE'), nullable=False),
        _owner(),
        sa.Column('direction', sa.String(length=4), nullable=False, server_default='in'),
        sa.Column('kind', sa.String(length=12), nullable=False, server_default='text'),
        sa.Column('body', sa.Text(), nullable=False, server_default=''),
        sa.Column('media', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('status', sa.String(length=12), nullable=False, server_default='received'),
        sa.Column('provider_message_id', sa.String(length=160), nullable=False, server_default=''),
        sa.Column('author', sa.String(length=160), nullable=False, server_default='customer'),
        sa.Column('ai', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('error', sa.Text(), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    for c in ('conversation_id', 'user_id', 'status', 'provider_message_id', 'created_at'):
        op.create_index(f'ix_crm_messages_{c}', 'crm_messages', [c])

    op.create_table(
        'crm_deals',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('customer_id', sa.String(length=36), nullable=True),
        sa.Column('lead_id', sa.String(length=36), nullable=True),
        sa.Column('title', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('value', sa.Float(), nullable=False, server_default='0'),
        sa.Column('currency', sa.String(length=3), nullable=False, server_default='INR'),
        sa.Column('stage', sa.String(length=14), nullable=False, server_default='new'),
        sa.Column('probability', sa.Integer(), nullable=True),
        sa.Column('expected_close', sa.String(length=10), nullable=False, server_default=''),
        sa.Column('owner', sa.String(length=160), nullable=False, server_default=''),
        sa.Column('notes', sa.Text(), nullable=False, server_default=''),
        sa.Column('lost_reason', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('position', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('closed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    for c in ('user_id', 'customer_id', 'lead_id', 'stage', 'created_at'):
        op.create_index(f'ix_crm_deals_{c}', 'crm_deals', [c])

    op.create_table(
        'crm_tasks',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('title', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('kind', sa.String(length=12), nullable=False, server_default='task'),
        sa.Column('due_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='open'),
        sa.Column('priority', sa.String(length=10), nullable=False, server_default='medium'),
        sa.Column('customer_id', sa.String(length=36), nullable=True),
        sa.Column('lead_id', sa.String(length=36), nullable=True),
        sa.Column('deal_id', sa.String(length=36), nullable=True),
        sa.Column('issue_id', sa.String(length=36), nullable=True),
        sa.Column('assignee', sa.String(length=160), nullable=False, server_default=''),
        sa.Column('notes', sa.Text(), nullable=False, server_default=''),
        sa.Column('origin', sa.String(length=20), nullable=False, server_default='manual'),
        sa.Column('dedupe_key', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('reminded_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('done_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    for c in ('user_id', 'due_at', 'status', 'customer_id', 'dedupe_key', 'created_at'):
        op.create_index(f'ix_crm_tasks_{c}', 'crm_tasks', [c])

    op.create_table(
        'crm_recommendations',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('customer_id', sa.String(length=36), nullable=True),
        sa.Column('kind', sa.String(length=14), nullable=False, server_default='product'),
        sa.Column('item', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('reason', sa.Text(), nullable=False, server_default=''),
        sa.Column('strength', sa.Float(), nullable=False, server_default='0'),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='open'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('decided_at', sa.DateTime(timezone=True), nullable=True),
    )
    for c in ('user_id', 'customer_id', 'status'):
        op.create_index(f'ix_crm_recommendations_{c}', 'crm_recommendations', [c])


def downgrade() -> None:
    for t in ('crm_recommendations', 'crm_tasks', 'crm_deals', 'crm_messages', 'crm_conversations', 'crm_settings'):
        op.drop_table(t)
    with op.batch_alter_table('call_leads') as b:
        b.drop_column('owner')
        b.drop_column('source')
    with op.batch_alter_table('support_issues') as b:
        b.drop_index('ix_support_issues_sla_due_at')
        for name in ('sla_breached', 'first_response_at', 'sla_due_at'):
            b.drop_column(name)
