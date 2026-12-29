"""scope team-selection deadline locks to their draft team

Revision ID: 0022_team_selection_lock_owner
Revises: 0021_player_custom_palettes
Create Date: 2026-08-29 00:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022_team_selection_lock_owner"
down_revision: str | None = "0021_player_custom_palettes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("team_selection_fixture_locks") as batch:
        batch.add_column(sa.Column("draft_team_id", sa.String(length=64), nullable=True))
        batch.create_foreign_key(
            "team_selection_fixture_locks_draft_team_id_fkey",
            "draft_teams",
            ["draft_team_id"],
            ["id"],
        )
    op.create_index(
        "ix_team_selection_fixture_locks_scope",
        "team_selection_fixture_locks",
        ["season_id", "draft_team_id", "gameweek"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_team_selection_fixture_locks_scope",
        table_name="team_selection_fixture_locks",
    )
    with op.batch_alter_table("team_selection_fixture_locks") as batch:
        batch.drop_constraint("team_selection_fixture_locks_draft_team_id_fkey", type_="foreignkey")
        batch.drop_column("draft_team_id")
