"""AI Autopilot: projects, runs, events, checkpoints, model-router telemetry and preferences.

Revision ID: 0024
Revises: 0023
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0024'
down_revision: str | None = '0023'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True)


def _project() -> sa.Column:
    return sa.Column('project_id', sa.String(length=36), sa.ForeignKey('ap_projects.id', ondelete='CASCADE'),
                     nullable=False)


def upgrade() -> None:
    op.create_table(
        'ap_projects',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('name', sa.String(length=200), nullable=False),
        sa.Column('description', sa.Text(), nullable=False, server_default=''),
        sa.Column('requirement', sa.Text(), nullable=False, server_default=''),
        sa.Column('category', sa.String(length=40), nullable=False, server_default=''),
        sa.Column('stack', sa.String(length=40), nullable=False, server_default=''),
        sa.Column('folder', sa.String(length=200), nullable=False),
        sa.Column('status', sa.String(length=24), nullable=False, server_default='draft'),
        sa.Column('phase', sa.String(length=24), nullable=False, server_default=''),
        sa.Column('progress', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('current_agent', sa.String(length=60), nullable=False, server_default=''),
        sa.Column('current_task', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('verified', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('questions', sa.Text(), nullable=False, server_default='[]'),
        sa.Column('plan', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('settings', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('archived', sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column('tokens_in', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('tokens_out', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('cost', sa.Float(), nullable=False, server_default='0'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_ap_projects_user_id', 'ap_projects', ['user_id'])
    op.create_index('ix_ap_projects_status', 'ap_projects', ['status'])
    op.create_index('ix_ap_projects_archived', 'ap_projects', ['archived'])
    op.create_index('ix_ap_projects_updated_at', 'ap_projects', ['updated_at'])

    op.create_table(
        'ap_runs',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _project(),
        _owner(),
        sa.Column('kind', sa.String(length=20), nullable=False, server_default='autopilot'),
        sa.Column('status', sa.String(length=20), nullable=False, server_default='running'),
        sa.Column('title', sa.String(length=300), nullable=False, server_default=''),
        sa.Column('log', sa.Text(), nullable=False, server_default=''),
        sa.Column('result', sa.Text(), nullable=False, server_default='{}'),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index('ix_ap_runs_project_id', 'ap_runs', ['project_id'])
    op.create_index('ix_ap_runs_user_id', 'ap_runs', ['user_id'])
    op.create_index('ix_ap_runs_started_at', 'ap_runs', ['started_at'])

    op.create_table(
        'ap_events',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _project(),
        sa.Column('agent', sa.String(length=60), nullable=False, server_default=''),
        sa.Column('kind', sa.String(length=20), nullable=False, server_default='info'),
        sa.Column('message', sa.Text(), nullable=False, server_default=''),
        sa.Column('at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_ap_events_project_id', 'ap_events', ['project_id'])
    op.create_index('ix_ap_events_at', 'ap_events', ['at'])

    op.create_table(
        'ap_checkpoints',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _project(),
        sa.Column('label', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('file_count', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('size', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_ap_checkpoints_project_id', 'ap_checkpoints', ['project_id'])

    op.create_table(
        'ap_model_calls',
        sa.Column('id', sa.String(length=36), primary_key=True),
        _owner(),
        sa.Column('project_id', sa.String(length=36), nullable=True),
        sa.Column('task', sa.String(length=30), nullable=False, server_default=''),
        sa.Column('model', sa.String(length=200), nullable=False, server_default=''),
        sa.Column('ok', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('latency_ms', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('tokens_in', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('tokens_out', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('cost', sa.Float(), nullable=False, server_default='0'),
        sa.Column('error', sa.String(length=500), nullable=False, server_default=''),
        sa.Column('at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_ap_model_calls_user_id', 'ap_model_calls', ['user_id'])
    op.create_index('ix_ap_model_calls_project_id', 'ap_model_calls', ['project_id'])
    op.create_index('ix_ap_model_calls_at', 'ap_model_calls', ['at'])

    op.create_table(
        'ap_prefs',
        sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('routes', sa.Text(), nullable=False, server_default='{}'),
    )


def downgrade() -> None:
    op.drop_table('ap_prefs')
    for name in ('ap_model_calls', 'ap_checkpoints', 'ap_events', 'ap_runs', 'ap_projects'):
        op.drop_table(name)
