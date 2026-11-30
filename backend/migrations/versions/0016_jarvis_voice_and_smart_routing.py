"""JARVIS voice preferences and smart (complexity-based) routing.

Revision ID: 0016
Revises: 0015
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0016'
down_revision: str | None = '0015'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('jarvis_settings', schema=None) as batch_op:
        batch_op.add_column(sa.Column('smart_routing', sa.Boolean(), nullable=False, server_default=sa.true()))
        batch_op.add_column(sa.Column('voice_prefs', sa.Text(), nullable=False, server_default='{}'))


def downgrade() -> None:
    with op.batch_alter_table('jarvis_settings', schema=None) as batch_op:
        batch_op.drop_column('voice_prefs')
        batch_op.drop_column('smart_routing')
