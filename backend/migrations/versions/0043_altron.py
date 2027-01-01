"""ALTRON's own store: settings, conversations, memory and execution log.

Revision ID: 0043
Revises: 0042
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0043"
down_revision: str | None = "0042"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _base(name: str, *cols) -> None:
    op.create_table(
        name,
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True),
        *cols,
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, index=True),
    )


def upgrade() -> None:
    op.create_table(
        "altron_settings",
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("voice_prefs", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("paused", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("keep_history", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    _base(
        "altron_chats",
        sa.Column("title", sa.String(120), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, index=True),
    )
    _base(
        "altron_turns",
        sa.Column("chat_id", sa.String(36), sa.ForeignKey("altron_chats.id", ondelete="CASCADE"), nullable=False,
                  index=True),
        sa.Column("question", sa.Text(), nullable=False, server_default=""),
        sa.Column("reply", sa.Text(), nullable=False, server_default=""),
        sa.Column("data", sa.Text(), nullable=False, server_default="{}"),
    )
    _base(
        "altron_memories",
        sa.Column("kind", sa.String(20), nullable=False, server_default="fact"),
        sa.Column("content", sa.Text(), nullable=False),
    )
    _base(
        "altron_log",
        sa.Column("kind", sa.String(12), nullable=False, server_default="answer"),
        sa.Column("title", sa.String(300), nullable=False, server_default=""),
        sa.Column("detail", sa.Text(), nullable=False, server_default=""),
        sa.Column("ok", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("ms", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    for t in ("altron_log", "altron_memories", "altron_turns", "altron_chats", "altron_settings"):
        op.drop_table(t)
