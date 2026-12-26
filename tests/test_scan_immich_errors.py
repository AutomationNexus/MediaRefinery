"""One photo that Immich cannot deliver must not end a command-line scan."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import httpx
import pytest

from mediarefinery import cli
from mediarefinery.config import AppConfig, load_config, validate_config_data
from mediarefinery.immich import (
    SYNTHETIC_IMAGE_PREVIEW_BYTES,
    AssetRef,
    HttpImmichClient,
    ImmichCapabilities,
    ImmichClientError,
    MockImmichClient,
)
from mediarefinery.pipeline import MAX_IMMICH_ERRORS_IN_A_ROW, run_scan
from mediarefinery.reporter import Reporter, ScanSummary
from mediarefinery.state import MAX_FAILED_RUNS_IN_A_ROW, StateStore

NOT_FOUND = ("not_found", 404)
SERVER_ERROR = ("request_failed", 502)


class _Client(MockImmichClient):
    """Answers with the given error for the previews of some assets."""

    def __init__(self, count: int, errors: dict[int, tuple[str, int | None]], version: str):
        super().__init__(
            [
                AssetRef(
                    f"asset-{n}",
                    "image",
                    checksum=f"sha256:{version}",
                    metadata={"mock_raw_label": "raw_flag"},
                )
                for n in range(count)
            ],
            capabilities=ImmichCapabilities(tags=True),
        )
        self.errors = {f"asset-{n}": error for n, error in errors.items()}

    def get_preview_bytes(self, asset_id: str) -> bytes | None:
        if asset_id in self.errors:
            code, status = self.errors[asset_id]
            raise ImmichClientError("no preview", error_code=code, status_code=status)
        return super().get_preview_bytes(asset_id)


def _live_config() -> AppConfig:
    raw = dict(load_config("templates/config.example.yml").raw)
    raw["actions"] = {**raw["actions"], "dry_run": False}
    return validate_config_data(raw)


def _scan(
    path: Path,
    errors: dict[int, tuple[str, int | None]],
    *,
    count: int = 3,
    version: str = "one",
    dry_run: bool = False,
) -> ScanSummary:
    return run_scan(
        _live_config(),
        state_path=path,
        dry_run_override=True if dry_run else None,
        client=_Client(count, errors, version),
    )


def _counts(summary: ScanSummary) -> tuple[int, int, int]:
    return summary.processed, summary.skipped, summary.errors


def _report(path: Path) -> str:
    with StateStore(path) as store:
        report = store.get_run_report()
    assert report is not None
    return Reporter().render_run_report(report)


@pytest.mark.parametrize("error", [NOT_FOUND, SERVER_ERROR, ("request_failed", 400)])
def test_scan_goes_on_and_the_next_one_tries_again(tmp_path, error) -> None:
    """The photos behind the broken one are reached in the same run."""
    path = tmp_path / "state.sqlite3"

    assert _counts(_scan(path, {0: error})) == (2, 0, 1)
    assert f"| immich | {error[0]} | 1 | 1 |" in _report(path)
    assert _counts(_scan(path, {})) == (1, 2, 0)
    assert _counts(_scan(path, {})) == (0, 3, 0)


def test_photo_that_never_comes_is_given_up_and_listed(tmp_path) -> None:
    """Dry runs do not use up tries, and a new version gets its own."""
    path = tmp_path / "state.sqlite3"

    for _ in range(MAX_FAILED_RUNS_IN_A_ROW):
        assert _scan(path, {0: NOT_FOUND}).errors == 1
        assert _scan(path, {0: NOT_FOUND}, dry_run=True).errors == 1
        assert _counts(_scan(path, {}, count=0)) == (0, 0, 0)
    assert "| asset-0 | read_asset | not_found |" in _report(path)
    assert _counts(_scan(path, {0: NOT_FOUND})) == (0, 3, 0)

    assert _counts(_scan(path, {0: NOT_FOUND}, version="two")) == (2, 0, 1)
    assert "## Given Up" not in _report(path)
    assert _counts(_scan(path, {}, version="two")) == (1, 2, 0)


@pytest.mark.parametrize(
    "error", [("auth_failed", 401), ("network_unreachable", None)]
)
def test_error_of_the_whole_server_ends_the_scan(
    tmp_path, monkeypatch, capsys, error
) -> None:
    """The message is shown once, and no photo loses a try."""
    path = tmp_path / "state.sqlite3"
    client = _Client(3, dict.fromkeys(range(3), error), "one")
    monkeypatch.setattr(cli, "create_http_immich_client", lambda _config: client)
    monkeypatch.setattr(cli, "load_config", lambda _path: _live_config())

    for _ in range(MAX_FAILED_RUNS_IN_A_ROW):
        assert cli.main(["scan", "--immich-http", "--state-path", str(path)]) == 2
    assert "Scan aborted: Immich HTTP failed: no preview" in capsys.readouterr().err
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM errors").fetchone() == (0,)

    assert _counts(_scan(path, {})) == (3, 0, 0)


def test_many_server_errors_in_a_row_end_the_scan(tmp_path) -> None:
    """A broken server is not asked for every photo, missing photos are no sign of it."""
    path = tmp_path / "state.sqlite3"
    count = MAX_IMMICH_ERRORS_IN_A_ROW + 1

    assert _scan(path, dict.fromkeys(range(count), NOT_FOUND), count=count).errors == count
    path = tmp_path / "other.sqlite3"
    for run in range(1, MAX_FAILED_RUNS_IN_A_ROW + 1):
        with pytest.raises(ImmichClientError):
            _scan(path, dict.fromkeys(range(count), SERVER_ERROR), count=count)
        with sqlite3.connect(path) as conn:
            assert conn.execute("SELECT COUNT(*) FROM errors").fetchone() == (
                run * MAX_IMMICH_ERRORS_IN_A_ROW,
            )

    # The server was the problem, so none of the photos is given up.
    assert _counts(_scan(path, {}, count=count)) == (count, 0, 0)


def test_photo_that_only_times_out_does_not_end_the_scan(tmp_path) -> None:
    """The server took the request, so it is reachable for the next photo."""

    def handler(request: httpx.Request) -> httpx.Response:
        if "asset-0" in request.url.path:
            raise httpx.ReadTimeout("slow", request=request)
        return httpx.Response(200, content=SYNTHETIC_IMAGE_PREVIEW_BYTES)

    http = HttpImmichClient(
        base_url="https://immich.example.com",
        api_key="not-a-real-key",
        max_retries=0,
        transport=httpx.MockTransport(handler),
    )
    client = _Client(3, {}, "one")
    client.get_preview_bytes = http.get_preview_bytes

    summary = run_scan(
        _live_config(), state_path=tmp_path / "state.sqlite3", client=client
    )

    assert _counts(summary) == (2, 0, 1)


def test_state_file_without_the_checksum_of_errors_still_opens(tmp_path) -> None:
    """State files written before this release have no such column."""
    path = tmp_path / "state.sqlite3"
    _scan(path, {})
    conn = sqlite3.connect(path)
    if "asset_checksum" in {row[1] for row in conn.execute("PRAGMA table_info(errors)")}:
        conn.execute("ALTER TABLE errors DROP COLUMN asset_checksum")
    conn.commit()
    conn.close()

    assert _counts(_scan(path, {})) == (0, 3, 0)
