"""Plan or apply a Castle data import to a local SQLite database."""

import argparse
import json
import os
from pathlib import Path

from sqlalchemy.engine import URL

from cdl_api.contracts.castle_sync import CastleSyncConfig
from cdl_api.database import build_session_factory
from cdl_api.repositories.castle_sync import CastleSyncRepository
from cdl_api.settings import Settings

PRIVATE_REVIEW_FIELDS = {
    "team_match_review",
    "team_fuzzy_matches",
    "fixture_team_review",
    "fixture_evidence_review",
    "lineup_review",
}


def database_path(value: str) -> Path:
    path = Path(value).expanduser().resolve(strict=True)
    if not path.is_file():
        raise argparse.ArgumentTypeError("Provide an existing migrated SQLite file.")
    with path.open("rb") as database:
        if database.read(16) != b"SQLite format 3\x00":
            raise argparse.ArgumentTypeError("Provide an existing migrated SQLite file.")
    return path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=database_path, required=True)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--bundle", type=Path, help="Private Castle collector JSON")
    source.add_argument("--draw-snapshot", type=Path, action="append")
    parser.add_argument("--source-revision", help="Git commit containing the fork snapshots")
    parser.add_argument("--config", type=Path, help="JSON CastleSyncConfig with reviewed mappings")
    parser.add_argument("--apply", metavar="PLAN_DIGEST")
    parser.add_argument("--allow-projection-gaps", action="store_true")
    parser.add_argument("--private-report", type=Path, help="New local file for detailed review")
    args = parser.parse_args()
    config = (
        CastleSyncConfig.model_validate_json(args.config.read_text())
        if args.config
        else CastleSyncConfig()
    )
    settings = Settings(
        repository_mode="sqlite",
        database_url=URL.create("sqlite", database=str(args.database)).render_as_string(),
    )
    repository = CastleSyncRepository(build_session_factory(settings))
    if args.bundle:
        report = repository.run(
            json.loads(args.bundle.read_text()),
            config,
            apply=args.apply is not None,
            expected_plan=args.apply or "",
            allow_projection_gaps=args.allow_projection_gaps,
        )
    else:
        if not args.source_revision or config.projection != "archive":
            parser.error("Draw snapshots require a source revision and archive projection.")
        snapshots = {path.name: json.loads(path.read_text()) for path in args.draw_snapshot}
        if len(snapshots) != len(args.draw_snapshot):
            parser.error("Draw snapshot filenames must be distinct.")
        report = repository.archive_fork_draws(
            snapshots, args.source_revision, config, expected_plan=args.apply
        )
    if args.private_report:
        fd = os.open(args.private_report, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as output:
            json.dump(report, output, indent=2)
    print(json.dumps({k: v for k, v in report.items() if k not in PRIVATE_REVIEW_FIELDS}, indent=2))


if __name__ == "__main__":
    main()
