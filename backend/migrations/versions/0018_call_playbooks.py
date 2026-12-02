"""Call playbooks: catalog (projects/services with price + availability), leads, appointments, call purpose,
industry / languages / follow-up / CRM webhook settings.

Revision ID: 0018
Revises: 0017
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0018'
down_revision: str | None = '0017'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True,
                     index=True)


def upgrade() -> None:
    op.create_table(
        'call_catalog_items',
        sa.Column('id', sa.String(36), primary_key=True),
        _owner(),
        sa.Column('name', sa.String(160), nullable=False),
        sa.Column('category', sa.String(60), nullable=False, server_default=''),
        sa.Column('location', sa.String(160), nullable=False, server_default=''),
        sa.Column('price_min', sa.Float(), nullable=True),
        sa.Column('price_max', sa.Float(), nullable=True),
        sa.Column('currency', sa.String(8), nullable=False, server_default='INR'),
        sa.Column('price_note', sa.String(160), nullable=False, server_default=''),
        sa.Column('availability', sa.String(12), nullable=False, server_default='available'),
        sa.Column('units_left', sa.Integer(), nullable=True),
        sa.Column('details', sa.Text(), nullable=False, server_default=''),
        sa.Column('link', sa.String(500), nullable=False, server_default=''),
        sa.Column('active', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        'call_leads',
        sa.Column('id', sa.String(36), primary_key=True),
        _owner(),
        sa.Column('customer_id', sa.String(36), nullable=True, index=True),
        sa.Column('call_id', sa.String(36), nullable=True),
        sa.Column('name', sa.String(160), nullable=False, server_default=''),
        sa.Column('phone', sa.String(20), nullable=False, server_default=''),
        sa.Column('email', sa.String(320), nullable=False, server_default=''),
        sa.Column('industry', sa.String(30), nullable=False, server_default='general'),
        sa.Column('requirements', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('interests', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('score', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('temperature', sa.String(8), nullable=False, server_default='cold'),
        sa.Column('status', sa.String(16), nullable=False, server_default='new', index=True),
        sa.Column('next_follow_up_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('notes', sa.Text(), nullable=False, server_default=''),
        sa.Column('details_sent', sa.String(60), nullable=False, server_default=''),
        sa.Column('crm_synced_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('crm_error', sa.String(300), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, index=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        'call_appointments',
        sa.Column('id', sa.String(36), primary_key=True),
        _owner(),
        sa.Column('lead_id', sa.String(36), nullable=True, index=True),
        sa.Column('customer_id', sa.String(36), nullable=True),
        sa.Column('call_id', sa.String(36), nullable=True),
        sa.Column('kind', sa.String(40), nullable=False, server_default='appointment'),
        sa.Column('item', sa.String(160), nullable=False, server_default=''),
        sa.Column('starts_at', sa.DateTime(timezone=True), nullable=False, index=True),
        sa.Column('status', sa.String(12), nullable=False, server_default='booked'),
        sa.Column('notes', sa.Text(), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    with op.batch_alter_table('support_calls', schema=None) as batch_op:
        batch_op.add_column(sa.Column('purpose', sa.String(12), nullable=False, server_default='support'))
        batch_op.add_column(sa.Column('lead_id', sa.String(36), nullable=True))
        batch_op.create_index('ix_support_calls_lead_id', ['lead_id'])
    with op.batch_alter_table('support_settings', schema=None) as batch_op:
        batch_op.add_column(sa.Column('industry', sa.String(30), nullable=False, server_default='general'))
        batch_op.add_column(sa.Column('inbound_purpose', sa.String(12), nullable=False, server_default='support'))
        batch_op.add_column(sa.Column('languages', sa.Text(), nullable=False, server_default='["en", "hi"]'))
        batch_op.add_column(sa.Column('follow_up_days', sa.Integer(), nullable=False, server_default='2'))
        batch_op.add_column(sa.Column('crm_webhook_url', sa.String(500), nullable=False, server_default=''))
        batch_op.add_column(sa.Column('crm_webhook_secret', sa.Text(), nullable=False, server_default=''))


def downgrade() -> None:
    with op.batch_alter_table('support_settings', schema=None) as batch_op:
        for col in ('crm_webhook_secret', 'crm_webhook_url', 'follow_up_days', 'languages', 'inbound_purpose',
                    'industry'):
            batch_op.drop_column(col)
    with op.batch_alter_table('support_calls', schema=None) as batch_op:
        batch_op.drop_index('ix_support_calls_lead_id')
        batch_op.drop_column('lead_id')
        batch_op.drop_column('purpose')
    op.drop_table('call_appointments')
    op.drop_table('call_leads')
    op.drop_table('call_catalog_items')
