"""NEXORA project, timeline, and source-asset storage.

Revision ID: 0036
Revises: 0035
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "nexora_projects",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False, server_default="Untitled project"),
        sa.Column("aspect_ratio", sa.String(length=8), nullable=False, server_default="16:9"),
        sa.Column("timeline", sa.Text(), nullable=False, server_default='{"version":1,"fps":30,"tracks":[]}'),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_nexora_projects_user_id", "nexora_projects", ["user_id"])
    op.create_index("ix_nexora_projects_created_at", "nexora_projects", ["created_at"])
    op.create_index("ix_nexora_projects_updated_at", "nexora_projects", ["updated_at"])

    op.create_table(
        "nexora_assets",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("project_id", sa.String(length=36), sa.ForeignKey("nexora_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("original_name", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("storage_name", sa.String(length=80), nullable=False, unique=True),
        sa.Column("mime_type", sa.String(length=120), nullable=False, server_default="application/octet-stream"),
        sa.Column("kind", sa.String(length=10), nullable=False, server_default="video"),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("duration_seconds", sa.Float(), nullable=False, server_default="0"),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_nexora_assets_project_id", "nexora_assets", ["project_id"])
    op.create_index("ix_nexora_assets_user_id", "nexora_assets", ["user_id"])
    op.create_index("ix_nexora_assets_created_at", "nexora_assets", ["created_at"])


def downgrade() -> None:
    for column in ("project_id", "user_id", "created_at"):
        op.drop_index(f"ix_nexora_assets_{column}", table_name="nexora_assets")
    op.drop_table("nexora_assets")
    for column in ("user_id", "created_at", "updated_at"):
        op.drop_index(f"ix_nexora_projects_{column}", table_name="nexora_projects")
    op.drop_table("nexora_projects")
