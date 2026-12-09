"""CRM phase 2: customer profile fields, automation pause, command history, automation rules + runs, campaigns.

Revision ID: 0031
Revises: 0030
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0031'
down_revision: str | None = '0030'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True)


def upgrade() -> None:
    with op.batch_alter_table('support_customers') as b:
        b.add_column(sa.Column('company', sa.String(length=160), nullable=False, server_default=''))
        b.add_column(sa.Column('location', sa.String(length=160), nullable=False, server_default=''))
        b.add_column(sa.Column('category', sa.String(length=60), nullable=False, server_default=''))
        b.add_column(sa.Column('tags', sa.Text(), nullable=False, server_default='[]'))
        b.add_column(sa.Column('owner', sa.String(length=160), nullable=False, server_default=''))
        b.add_column(sa.Column('lifecycle', sa.String(length=12), nullable=False, server_default='lead'))
    with op.batch_alter_table('crm_settings') as b:
        b.add_column(sa.Column('automation_paused', sa.Boolean(), nullable=False, server_default=sa.false()))
        b.add_column(sa.Column('paused_by', sa.String(length=160), nullable=False, server_default=''))

    op.create_table(
        'crm_command_logs',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('text', sa.String(length=500), nullable=False, server_default=''),
        sa.Column('intent', sa.String(length=40), nullable=False, server_default=''),
        sa.Column('reply', sa.Text(), nullable=False, server_default=''),
        sa.Column('status', sa.String(length=12), nullable=False, server_default='done'),
        sa.Column('undo', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('context', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_crm_command_logs_user_id', 'crm_command_logs', ['user_id'])
    op.create_index('ix_crm_command_logs_created_at', 'crm_command_logs', ['created_at'])

    op.create_table(
        'crm_automations',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('name', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('trigger', sa.String(length=30), nullable=False, server_default='message_received'),
        sa.Column('conditions', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('actions', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('enabled', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('history', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('runs', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('failures', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('last_run_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_crm_automations_user_id', 'crm_automations', ['user_id'])
    op.create_index('ix_crm_automations_trigger', 'crm_automations', ['trigger'])

    op.create_table(
        'crm_automation_runs',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('automation_id', sa.String(length=36), sa.ForeignKey('crm_automations.id', ondelete='CASCADE'),
                  nullable=False),
        _owner(),
        sa.Column('trigger', sa.String(length=30), nullable=False, server_default=''),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='ok'),
        sa.Column('event_key', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('detail', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    for c in ('automation_id', 'user_id', 'event_key', 'created_at'):
        op.create_index(f'ix_crm_automation_runs_{c}', 'crm_automation_runs', [c])

    op.create_table(
        'crm_campaigns',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('name', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('template', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('language', sa.String(length=10), nullable=False, server_default='en'),
        sa.Column('params', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('segment', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='draft'),
        sa.Column('per_minute', sa.Integer(), nullable=False, server_default='20'),
        sa.Column('approved_by', sa.String(length=160), nullable=False, server_default=''),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_crm_campaigns_user_id', 'crm_campaigns', ['user_id'])
    op.create_index('ix_crm_campaigns_status', 'crm_campaigns', ['status'])

    op.create_table(
        'crm_campaign_recipients',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('campaign_id', sa.String(length=36), sa.ForeignKey('crm_campaigns.id', ondelete='CASCADE'),
                  nullable=False),
        _owner(),
        sa.Column('customer_id', sa.String(length=36), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False, server_default='pending'),
        sa.Column('message_id', sa.String(length=36), nullable=True),
        sa.Column('error', sa.String(length=500), nullable=False, server_default=''),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('campaign_id', 'customer_id', name='uq_campaign_customer'),
    )
    for c in ('campaign_id', 'user_id', 'customer_id', 'status'):
        op.create_index(f'ix_crm_campaign_recipients_{c}', 'crm_campaign_recipients', [c])


def downgrade() -> None:
    for t in ('crm_campaign_recipients', 'crm_campaigns', 'crm_automation_runs', 'crm_automations',
              'crm_command_logs'):
        op.drop_table(t)
    with op.batch_alter_table('crm_settings') as b:
        b.drop_column('paused_by')
        b.drop_column('automation_paused')
    with op.batch_alter_table('support_customers') as b:
        for name in ('lifecycle', 'owner', 'tags', 'category', 'location', 'company'):
            b.drop_column(name)
