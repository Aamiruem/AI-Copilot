"""Life OS 2: projects, the JARVIS orchestrator's agent runs (with bound approvals), personal automations with an
audit trail, and the personal pause switch.

Revision ID: 0033
Revises: 0032
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0033'
down_revision: str | None = '0032'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _id() -> sa.Column:
    return sa.Column('id', sa.String(length=36), nullable=False, primary_key=True)


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True)


def _ts(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade() -> None:
    op.create_table(
        'life_projects', _id(), _owner(),
        sa.Column('name', sa.String(length=160), nullable=False),
        sa.Column('area', sa.String(length=20), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False),
        sa.Column('progress', sa.Integer(), nullable=False),
        sa.Column('repo', sa.String(length=300), nullable=False),
        sa.Column('next_step', sa.String(length=200), nullable=False),
        sa.Column('due', sa.String(length=10), nullable=False),
        sa.Column('notes', sa.Text(), nullable=False),
        _ts('created_at'), _ts('updated_at'),
    )
    op.create_index('ix_life_projects_user_id', 'life_projects', ['user_id'])
    op.create_index('ix_life_projects_due', 'life_projects', ['due'])
    op.create_table(
        'life_agent_runs', _id(), _owner(),
        sa.Column('text', sa.Text(), nullable=False),
        sa.Column('source', sa.String(length=10), nullable=False),
        sa.Column('lang', sa.String(length=10), nullable=False),
        sa.Column('agent', sa.String(length=20), nullable=False),
        sa.Column('level', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=20), nullable=False),
        sa.Column('plan', sa.Text(), nullable=False),
        sa.Column('action_hash', sa.String(length=64), nullable=False),
        _ts('expires_at', True),
        sa.Column('states', sa.Text(), nullable=False),
        sa.Column('reply', sa.Text(), nullable=False),
        sa.Column('result', sa.Text(), nullable=False),
        _ts('created_at'), _ts('updated_at'),
    )
    op.create_index('ix_life_agent_runs_user_id', 'life_agent_runs', ['user_id'])
    op.create_index('ix_life_agent_runs_agent', 'life_agent_runs', ['agent'])
    op.create_index('ix_life_agent_runs_status', 'life_agent_runs', ['status'])
    op.create_index('ix_life_agent_runs_created_at', 'life_agent_runs', ['created_at'])
    op.create_table(
        'life_automations', _id(), _owner(),
        sa.Column('key', sa.String(length=30), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('at', sa.String(length=5), nullable=False),
        sa.Column('state', sa.Text(), nullable=False),
        sa.Column('last_day', sa.String(length=10), nullable=False),
        _ts('last_run_at', True),
        sa.Column('last_status', sa.String(length=10), nullable=False),
        sa.Column('last_result', sa.Text(), nullable=False),
        sa.Column('runs', sa.Integer(), nullable=False),
        sa.UniqueConstraint('user_id', 'key', name='uq_life_automation'),
    )
    op.create_index('ix_life_automations_user_id', 'life_automations', ['user_id'])
    op.create_table(
        'life_automation_runs', _id(), _owner(),
        sa.Column('key', sa.String(length=30), nullable=False),
        sa.Column('trigger', sa.String(length=10), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False),
        sa.Column('result', sa.Text(), nullable=False),
        _ts('created_at'),
    )
    op.create_index('ix_life_automation_runs_user_id', 'life_automation_runs', ['user_id'])
    op.create_index('ix_life_automation_runs_key', 'life_automation_runs', ['key'])
    op.create_index('ix_life_automation_runs_created_at', 'life_automation_runs', ['created_at'])
    op.create_table(
        'life_control',
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False,
                  primary_key=True),
        sa.Column('paused', sa.Boolean(), nullable=False),
        sa.Column('reason', sa.String(length=200), nullable=False),
        _ts('changed_at'),
    )


def downgrade() -> None:
    op.drop_table('life_control')
    op.drop_table('life_automation_runs')
    op.drop_table('life_automations')
    op.drop_table('life_agent_runs')
    op.drop_table('life_projects')
