"""Bind league invite links to one draft team."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0029_targeted_league_invites"
down_revision: str | None = "0028_league_invites"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("league_invites") as batch:
        batch.add_column(sa.Column("team_id", sa.String(length=64), nullable=True))
        batch.create_foreign_key("fk_league_invites_team_id", "draft_teams", ["team_id"], ["id"])
    op.create_index(
        "ix_league_invites_team_id",
        "league_invites",
        ["team_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_league_invites_team_id", table_name="league_invites")
    with op.batch_alter_table("league_invites") as batch:
        batch.drop_constraint("fk_league_invites_team_id", type_="foreignkey")
        batch.drop_column("team_id")
