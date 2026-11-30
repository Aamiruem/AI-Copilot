"""Rename the product to Autopilot in the seeded welcome blog post.

Revision ID: 0015
Revises: 0014
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '0015'
down_revision: str | None = '0014'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

POST_ID = "00000000-0000-4000-8000-000000000001"


def _rename(old: str, new: str) -> None:
    op.get_bind().execute(
        sa.text("UPDATE blog_posts SET title = REPLACE(title, :old, :new), body = REPLACE(body, :old, :new), "
                "author_name = REPLACE(author_name, :old, :new) WHERE id = :id"),
        {"old": old, "new": new, "id": POST_ID},
    )


def upgrade() -> None:
    _rename("AAMIR AI", "Autopilot")


def downgrade() -> None:
    _rename("Autopilot", "AAMIR AI")
