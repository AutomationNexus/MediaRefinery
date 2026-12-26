"""A failed action is tried again by the next real runs, but not for ever."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from mediarefinery import pipeline
from mediarefinery.config import load_config, validate_config_data
from mediarefinery.immich import AssetRef, ImmichCapabilities, MockImmichClient
from mediarefinery.pipeline import run_scan
from mediarefinery.reporter import Reporter, ScanSummary
from mediarefinery.state import MAX_FAILED_RUNS_IN_A_ROW, StateStore


class _Album(MockImmichClient):
    """Refuses to add to an album while ``broken`` is set."""

    broken = True

    def add_to_album(self, album_id: str, asset_ids: list[str]) -> None:
        if self.broken:
            raise RuntimeError("album is not available")
        super().add_to_album(album_id, asset_ids)


def _scan(
    state_path: Path,
    *,
    broken: bool,
    checksum: str | None = "sha256:one",
    dry_run: bool = False,
    reprocess: bool = False,
    listed: int = 1,
) -> tuple[ScanSummary, _Album]:
    raw = dict(load_config("templates/config.example.yml").raw)
    raw["actions"] = {**raw["actions"], "dry_run": False}
    raw["scanner"] = {**raw["scanner"], "reprocess": reprocess}
    client = _Album(
        [
            AssetRef(
                "asset-1",
                "image",
                checksum=checksum,
                metadata={"mock_raw_label": "raw_flag"},
            )
        ]
        * listed,
        capabilities=ImmichCapabilities(tags=True),
    )
    client.broken = broken
    summary = run_scan(
        validate_config_data(raw),
        state_path=state_path,
        dry_run_override=True if dry_run else None,
        client=client,
    )
    return summary, client


def _report(state_path: Path) -> str:
    with StateStore(state_path) as store:
        report = store.get_run_report()
    assert report is not None
    return Reporter().render_run_report(report)


@pytest.mark.parametrize("checksum", ["sha256:one", None])
def test_next_real_run_repeats_a_failed_action_until_it_works(
    tmp_path, checksum
) -> None:
    """The album call works the second time, and then the asset is done."""
    path = tmp_path / "state.sqlite3"

    failed, _ = _scan(path, broken=True, checksum=checksum)
    assert (failed.processed, failed.errors) == (1, 1)

    repeated, client = _scan(path, broken=False, checksum=checksum)
    assert (repeated.processed, repeated.errors) == (1, 0)
    assert len(client.add_to_album_requests) == 1

    assert _scan(path, broken=False, checksum=checksum)[0].skipped == 1


def test_dry_run_does_not_repeat_or_settle_a_failed_action(tmp_path) -> None:
    """A dry run in between changes nothing for the real run."""
    path = tmp_path / "state.sqlite3"

    _scan(path, broken=True)
    assert _scan(path, broken=True, dry_run=True)[0].skipped == 1
    assert _scan(path, broken=False)[0].processed == 1


def test_action_that_never_works_is_given_up_and_listed(tmp_path) -> None:
    """After the limit the asset is skipped and named in the run report."""
    path = tmp_path / "state.sqlite3"

    for _ in range(MAX_FAILED_RUNS_IN_A_ROW):
        assert "## Given Up" not in (_report(path) if path.exists() else "")
        assert _scan(path, broken=True)[0].errors == 1
    for _ in range(2):
        assert "| asset-1 | add_to_review_album | album_action_failed |" in _report(path)
        quiet, _ = _scan(path, broken=True)
        assert (quiet.processed, quiet.skipped, quiet.errors) == (0, 1, 0)


def test_asset_listed_twice_in_a_scan_uses_one_try(tmp_path) -> None:
    """The limit counts runs, however often Immich lists the asset in each."""
    path = tmp_path / "state.sqlite3"

    for _ in range(MAX_FAILED_RUNS_IN_A_ROW):
        assert "## Given Up" not in (_report(path) if path.exists() else "")
        assert _scan(path, broken=True, listed=2)[0].errors >= 1
    assert "## Given Up" in _report(path)
    assert _scan(path, broken=True, listed=2)[0].skipped == 2


def test_changed_asset_and_reprocess_start_again_after_giving_up(tmp_path) -> None:
    """A new version gets its own tries, and reprocess always looks again."""
    path = tmp_path / "state.sqlite3"
    for _ in range(MAX_FAILED_RUNS_IN_A_ROW):
        _scan(path, broken=True)

    assert _scan(path, broken=True, checksum="sha256:two")[0].processed == 1
    assert "## Given Up" not in _report(path)
    assert _scan(path, broken=True, checksum="sha256:two")[0].processed == 1

    assert _scan(path, broken=False, checksum="sha256:two", reprocess=True)[0].errors == 0
    assert _scan(path, broken=False, checksum="sha256:two")[0].skipped == 1


def test_scan_cut_off_during_the_actions_leaves_the_asset_open(
    tmp_path, monkeypatch
) -> None:
    """Only an asset whose actions were tried counts as done."""
    path = tmp_path / "state.sqlite3"

    def cut_off(*_args: object) -> None:
        raise KeyboardInterrupt

    with monkeypatch.context() as patch:
        patch.setattr(pipeline.ActionExecutor, "execute", cut_off)
        with pytest.raises(KeyboardInterrupt):
            _scan(path, broken=False)

    assert _scan(path, broken=False)[0].processed == 1


def test_failed_action_in_an_older_state_file_is_repeated(tmp_path) -> None:
    """Rows of an older release are enough, nothing has to be done by hand."""
    path = tmp_path / "state.sqlite3"
    _scan(path, broken=True)
    conn = sqlite3.connect(path)
    conn.execute("ALTER TABLE classification_runs DROP COLUMN asset_checksum")
    conn.commit()
    conn.close()

    assert _scan(path, broken=False)[0].processed == 1
    assert _scan(path, broken=False)[0].skipped == 1
