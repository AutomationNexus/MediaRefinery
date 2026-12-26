"""A dry run must never hide work from a later real run."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from mediarefinery.config import AppConfig, load_config, validate_config_data
from mediarefinery.immich import AssetRef, ImmichCapabilities, MockImmichClient
from mediarefinery.pipeline import run_scan
from mediarefinery.reporter import ScanSummary
from mediarefinery.state import StateStore


def _live_config() -> AppConfig:
    raw = dict(load_config("templates/config.example.yml").raw)
    raw["actions"] = {**raw["actions"], "dry_run": False}
    return validate_config_data(raw)


def _scan(
    state_path: Path,
    *,
    dry_run: bool,
    checksum: str = "sha256:one",
    preview: bytes | None = None,
) -> tuple[ScanSummary, MockImmichClient]:
    asset = AssetRef(
        "asset-1", "image", checksum=checksum, metadata={"mock_raw_label": "raw_flag"}
    )
    client = MockImmichClient(
        [asset],
        capabilities=ImmichCapabilities(tags=True),
        preview_bytes_by_asset_id=None if preview is None else {"asset-1": preview},
    )
    summary = run_scan(
        _live_config(),
        state_path=state_path,
        dry_run_override=True if dry_run else None,
        client=client,
    )
    return summary, client


def test_real_run_processes_what_a_dry_run_only_looked_at(tmp_path) -> None:
    """The real run after a dry run carries the actions out."""
    state_path = tmp_path / "state.sqlite3"

    dry, dry_client = _scan(state_path, dry_run=True)
    real, real_client = _scan(state_path, dry_run=False)

    assert (dry.processed, dry_client.add_to_album_requests) == (1, [])
    assert (real.processed, real.skipped, real.errors) == (1, 0, 0)
    assert len(real_client.add_to_album_requests) == 1


def test_repeated_runs_of_the_same_kind_skip_finished_assets(tmp_path) -> None:
    """Dry runs stay quick, and a real run is not repeated by either kind."""
    state_path = tmp_path / "state.sqlite3"

    assert _scan(state_path, dry_run=True)[0].processed == 1
    assert _scan(state_path, dry_run=True)[0].skipped == 1
    assert _scan(state_path, dry_run=False)[0].processed == 1
    assert _scan(state_path, dry_run=False)[0].skipped == 1
    assert _scan(state_path, dry_run=True)[0].skipped == 1


def test_dry_run_on_a_changed_asset_does_not_hide_it_from_the_real_run(tmp_path) -> None:
    """The new version was only looked at, so the real run still owes it."""
    state_path = tmp_path / "state.sqlite3"

    _scan(state_path, dry_run=False, checksum="sha256:one")
    assert _scan(state_path, dry_run=True, checksum="sha256:two")[0].processed == 1
    assert _scan(state_path, dry_run=False, checksum="sha256:two")[0].processed == 1


def test_failed_run_on_a_changed_asset_does_not_hide_it(tmp_path) -> None:
    """An asset that could not be read is tried again."""
    state_path = tmp_path / "state.sqlite3"

    _scan(state_path, dry_run=False, checksum="sha256:one")
    broken, _ = _scan(state_path, dry_run=False, checksum="sha256:two", preview=b"")
    assert (broken.processed, broken.errors) == (0, 1)
    assert _scan(state_path, dry_run=False, checksum="sha256:two")[0].processed == 1


def test_state_file_of_an_older_version_keeps_real_work_and_frees_dry_runs(
    tmp_path,
) -> None:
    """Old rows carry no checksum of their own and are filled in on opening."""
    path = tmp_path / "state.sqlite3"
    with StateStore(path):
        pass
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        ALTER TABLE classification_runs DROP COLUMN asset_checksum;
        INSERT INTO runs(id, status, dry_run) VALUES (1, 'succeeded', 0), (2, 'succeeded', 1);
        INSERT INTO assets(asset_id, media_type, immich_checksum_or_version, last_processed)
        VALUES ('real', 'image', 'sha256:r', '2026-01-01'),
               ('cut off', 'image', 'sha256:c', '2026-01-01'),
               ('dry', 'image', 'sha256:d', '2026-01-01'),
               ('both', 'image', 'sha256:b', '2026-01-01');
        INSERT INTO classification_runs(run_id, asset_id, category_id, raw_scores_json)
        VALUES (1, 'real', 'ok', '{}'), (2, 'dry', 'ok', '{}'),
               (1, 'both', 'ok', '{}'), (2, 'both', 'ok', '{}'),
               (1, 'cut off', 'ok', '{}');
        INSERT INTO action_runs(run_id, asset_id, action_name, dry_run, would_apply, success)
        VALUES (1, 'real', 'no_action', 0, 0, 1), (2, 'dry', 'no_action', 1, 0, 1),
               (1, 'both', 'no_action', 0, 0, 1), (2, 'both', 'no_action', 1, 0, 1);
        """
    )
    conn.close()

    with StateStore(path) as store:

        def open_work(dry_run: bool) -> set[str]:
            return {
                asset_id
                for asset_id in ("real", "dry", "both", "cut off")
                if store.needs_processing(
                    AssetRef(asset_id, "image", checksum=f"sha256:{asset_id[0]}"),
                    dry_run=dry_run,
                )
            }

        # The version the real run saw of 'both' is not known: do it again. An
        # old release classified 'cut off' and stopped before its actions.
        assert open_work(dry_run=False) == {"dry", "both", "cut off"}
        assert open_work(dry_run=True) == {"cut off"}


def test_read_failure_in_a_state_file_of_an_older_version_is_tried_again(
    tmp_path,
) -> None:
    """The asset row already named the new version, but nobody had read it."""
    path = tmp_path / "state.sqlite3"
    _scan(path, dry_run=False, checksum="sha256:one")
    _scan(path, dry_run=False, checksum="sha256:two", preview=b"")
    conn = sqlite3.connect(path)
    conn.execute("ALTER TABLE classification_runs DROP COLUMN asset_checksum")
    conn.commit()
    conn.close()

    assert _scan(path, dry_run=False, checksum="sha256:two")[0].processed == 1
    assert _scan(path, dry_run=False, checksum="sha256:two")[0].skipped == 1
