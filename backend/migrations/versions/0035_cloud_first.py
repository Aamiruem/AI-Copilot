"""JARVIS engine policy: cloud first by default (the configured cloud model answers in ~1-2 s; the local engine is
the backup). Users who chose local only / cloud only keep their choice.

Revision ID: 0035
Revises: 0034
"""
from collections.abc import Sequence

from alembic import op

revision: str = '0035'
down_revision: str | None = '0034'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("UPDATE jarvis_settings SET policy = 'cloud_first' WHERE policy = 'local_first'")


def downgrade() -> None:
    op.execute("UPDATE jarvis_settings SET policy = 'local_first' WHERE policy = 'cloud_first'")
