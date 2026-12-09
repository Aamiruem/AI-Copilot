"""Life OS (My Life): My Day task fields, goals, habits, notes/shopping/dates, health logs and routines, money
(transactions, budgets, bills, savings), career (job applications, learning, study sessions) and saved reviews.

Revision ID: 0032
Revises: 0031
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0032'
down_revision: str | None = '0031'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column:
    return sa.Column('user_id', sa.String(length=36), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True)


def upgrade() -> None:
    with op.batch_alter_table('tasks') as b:
        b.add_column(sa.Column('category', sa.String(length=20), nullable=False, server_default='personal'))
        b.add_column(sa.Column('estimate_min', sa.Integer(), nullable=False, server_default='0'))
        b.add_column(sa.Column('done_at', sa.DateTime(timezone=True), nullable=True))
        b.add_column(sa.Column('goal_id', sa.String(length=36), nullable=True))
    op.create_table(
        'life_bills',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('kind', sa.String(length=12), nullable=False),
        sa.Column('amount', sa.Float(), nullable=False),
        sa.Column('category', sa.String(length=40), nullable=False),
        sa.Column('cycle', sa.String(length=8), nullable=False),
        sa.Column('next_due', sa.String(length=10), nullable=False),
        sa.Column('active', sa.Boolean(), nullable=False),
        sa.Column('last_paid', sa.String(length=10), nullable=False),
        sa.Column('reminded_for', sa.String(length=10), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_bills_user_id', 'life_bills', ['user_id'])
    op.create_index('ix_life_bills_next_due', 'life_bills', ['next_due'])
    op.create_table(
        'life_budgets',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('category', sa.String(length=40), nullable=False),
        sa.Column('monthly_limit', sa.Float(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('user_id', 'category', name='uq_budget_category'),
    )
    op.create_index('ix_life_budgets_user_id', 'life_budgets', ['user_id'])
    op.create_table(
        'life_goals',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('title', sa.String(length=200), nullable=False),
        sa.Column('area', sa.String(length=20), nullable=False),
        sa.Column('why', sa.String(length=None), nullable=False),
        sa.Column('target_date', sa.String(length=10), nullable=False),
        sa.Column('progress', sa.Integer(), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_goals_user_id', 'life_goals', ['user_id'])
    op.create_index('ix_life_goals_status', 'life_goals', ['status'])
    op.create_table(
        'life_habits',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('title', sa.String(length=160), nullable=False),
        sa.Column('area', sa.String(length=20), nullable=False),
        sa.Column('cadence', sa.String(length=10), nullable=False),
        sa.Column('active', sa.Boolean(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_habits_user_id', 'life_habits', ['user_id'])
    op.create_table(
        'life_items',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('kind', sa.String(length=10), nullable=False),
        sa.Column('title', sa.String(length=300), nullable=False),
        sa.Column('body', sa.String(length=None), nullable=False),
        sa.Column('date', sa.String(length=10), nullable=False),
        sa.Column('yearly', sa.Boolean(), nullable=False),
        sa.Column('done', sa.Boolean(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_items_user_id', 'life_items', ['user_id'])
    op.create_index('ix_life_items_kind', 'life_items', ['kind'])
    op.create_table(
        'life_jobs',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('company', sa.String(length=160), nullable=False),
        sa.Column('role', sa.String(length=160), nullable=False),
        sa.Column('location', sa.String(length=120), nullable=False),
        sa.Column('link', sa.String(length=500), nullable=False),
        sa.Column('status', sa.String(length=12), nullable=False),
        sa.Column('applied_on', sa.String(length=10), nullable=False),
        sa.Column('next_step', sa.String(length=200), nullable=False),
        sa.Column('next_date', sa.String(length=10), nullable=False),
        sa.Column('skills', sa.String(length=None), nullable=False),
        sa.Column('salary', sa.String(length=60), nullable=False),
        sa.Column('notes', sa.String(length=None), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_jobs_user_id', 'life_jobs', ['user_id'])
    op.create_index('ix_life_jobs_status', 'life_jobs', ['status'])
    op.create_index('ix_life_jobs_next_date', 'life_jobs', ['next_date'])
    op.create_table(
        'life_learning',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('topic', sa.String(length=160), nullable=False),
        sa.Column('kind', sa.String(length=10), nullable=False),
        sa.Column('level', sa.Integer(), nullable=False),
        sa.Column('target_level', sa.Integer(), nullable=False),
        sa.Column('weekly_hours', sa.Float(), nullable=False),
        sa.Column('status', sa.String(length=10), nullable=False),
        sa.Column('notes', sa.String(length=None), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_learning_user_id', 'life_learning', ['user_id'])
    op.create_table(
        'life_logs',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('kind', sa.String(length=12), nullable=False),
        sa.Column('amount', sa.Float(), nullable=False),
        sa.Column('note', sa.String(length=300), nullable=False),
        sa.Column('day', sa.String(length=10), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_logs_user_id', 'life_logs', ['user_id'])
    op.create_index('ix_life_logs_kind', 'life_logs', ['kind'])
    op.create_index('ix_life_logs_day', 'life_logs', ['day'])
    op.create_table(
        'life_reviews',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('kind', sa.String(length=10), nullable=False),
        sa.Column('period', sa.String(length=10), nullable=False),
        sa.Column('text', sa.String(length=None), nullable=False),
        sa.Column('data', sa.String(length=None), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('user_id', 'kind', 'period', name='uq_life_review'),
    )
    op.create_index('ix_life_reviews_user_id', 'life_reviews', ['user_id'])
    op.create_table(
        'life_routines',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('kind', sa.String(length=12), nullable=False),
        sa.Column('title', sa.String(length=160), nullable=False),
        sa.Column('every_min', sa.Integer(), nullable=False),
        sa.Column('start', sa.String(length=5), nullable=False),
        sa.Column('end', sa.String(length=5), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('last_sent_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_routines_user_id', 'life_routines', ['user_id'])
    op.create_table(
        'life_savings',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('target', sa.Float(), nullable=False),
        sa.Column('saved', sa.Float(), nullable=False),
        sa.Column('target_date', sa.String(length=10), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_savings_user_id', 'life_savings', ['user_id'])
    op.create_table(
        'life_study',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('learning_id', sa.String(length=36), nullable=True),
        sa.Column('topic', sa.String(length=160), nullable=False),
        sa.Column('minutes', sa.Integer(), nullable=False),
        sa.Column('day', sa.String(length=10), nullable=False),
        sa.Column('note', sa.String(length=300), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_study_user_id', 'life_study', ['user_id'])
    op.create_index('ix_life_study_learning_id', 'life_study', ['learning_id'])
    op.create_index('ix_life_study_day', 'life_study', ['day'])
    op.create_table(
        'life_txns',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        _owner(),
        sa.Column('kind', sa.String(length=8), nullable=False),
        sa.Column('amount', sa.Float(), nullable=False),
        sa.Column('currency', sa.String(length=3), nullable=False),
        sa.Column('category', sa.String(length=40), nullable=False),
        sa.Column('note', sa.String(length=300), nullable=False),
        sa.Column('day', sa.String(length=10), nullable=False),
        sa.Column('source', sa.String(length=12), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index('ix_life_txns_user_id', 'life_txns', ['user_id'])
    op.create_index('ix_life_txns_kind', 'life_txns', ['kind'])
    op.create_index('ix_life_txns_category', 'life_txns', ['category'])
    op.create_index('ix_life_txns_day', 'life_txns', ['day'])
    op.create_table(
        'life_habit_logs',
        sa.Column('id', sa.String(length=36), nullable=False, primary_key=True),
        sa.Column('habit_id', sa.String(length=36), sa.ForeignKey('life_habits.id', ondelete='CASCADE'), nullable=False),
        _owner(),
        sa.Column('day', sa.String(length=10), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint('habit_id', 'day', name='uq_habit_day'),
    )
    op.create_index('ix_life_habit_logs_habit_id', 'life_habit_logs', ['habit_id'])
    op.create_index('ix_life_habit_logs_user_id', 'life_habit_logs', ['user_id'])
    op.create_index('ix_life_habit_logs_day', 'life_habit_logs', ['day'])


def downgrade() -> None:
    op.drop_table('life_habit_logs')
    op.drop_table('life_txns')
    op.drop_table('life_study')
    op.drop_table('life_savings')
    op.drop_table('life_routines')
    op.drop_table('life_reviews')
    op.drop_table('life_logs')
    op.drop_table('life_learning')
    op.drop_table('life_jobs')
    op.drop_table('life_items')
    op.drop_table('life_habits')
    op.drop_table('life_goals')
    op.drop_table('life_budgets')
    op.drop_table('life_bills')
    with op.batch_alter_table('tasks') as b:
        b.drop_column('goal_id')
        b.drop_column('done_at')
        b.drop_column('estimate_min')
        b.drop_column('category')
