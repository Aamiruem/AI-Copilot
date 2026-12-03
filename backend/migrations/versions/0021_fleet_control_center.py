"""Multi-Agent Control Center: agent operator state and per-tool permissions.

Revision ID: 0021
Revises: 0020
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0021'
down_revision: str | None = '0020'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'fleet_agents',
        sa.Column('agent_id', sa.String(length=40), primary_key=True),
        sa.Column('state', sa.String(length=12), nullable=False, server_default='active'),
        sa.Column('level', sa.String(length=12), nullable=False, server_default='standard'),
        sa.Column('model', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('note', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('cleared_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('updated_by', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        'fleet_permissions',
        sa.Column('id', sa.String(length=36), primary_key=True),
        sa.Column('agent_id', sa.String(length=40), nullable=False),
        sa.Column('tool', sa.String(length=100), nullable=False),
        sa.Column('access', sa.String(length=12), nullable=False),
        sa.Column('reason', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('granted_by', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('revoked_by', sa.String(length=120), nullable=False, server_default=''),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_fleet_permissions_agent_id', 'fleet_permissions', ['agent_id'])
    op.create_index('ix_fleet_permissions_created_at', 'fleet_permissions', ['created_at'])


def downgrade() -> None:
    op.drop_index('ix_fleet_permissions_created_at', table_name='fleet_permissions')
    op.drop_index('ix_fleet_permissions_agent_id', table_name='fleet_permissions')
    op.drop_table('fleet_permissions')
    op.drop_table('fleet_agents')
