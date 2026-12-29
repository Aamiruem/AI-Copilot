"""Social video: the daily video plan (one JSON document per workspace) and when it last ran.

Revision ID: 0040
Revises: 0039
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0040"
down_revision: str | None = "0039"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("social_settings") as b:
        b.add_column(sa.Column("video_plan", sa.Text(), nullable=False, server_default="{}"))
        b.add_column(sa.Column("last_video_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("social_settings") as b:
        b.drop_column("last_video_at")
        b.drop_column("video_plan")
