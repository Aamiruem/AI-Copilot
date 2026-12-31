"""Tasks that take several days (first day) and the alarm that rings once when a task is due.

Revision ID: 0041
Revises: 0040
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0041"
down_revision: str | None = "0040"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("tasks") as b:
        b.add_column(sa.Column("start_day", sa.String(10), nullable=False, server_default=""))
        b.add_column(sa.Column("reminded_for", sa.String(40), nullable=False, server_default=""))


def downgrade() -> None:
    with op.batch_alter_table("tasks") as b:
        b.drop_column("reminded_for")
        b.drop_column("start_day")
