"""Auto-scan starts another scan for uploads whose scan did not succeed."""

from __future__ import annotations

import threading
from datetime import UTC, datetime

import httpx
import pytest

from mediarefinery.immich import ImmichClientError, MockImmichClient
from mediarefinery.service import auto_scan, scheduler
from mediarefinery.service.security import AesGcmCipher
from mediarefinery.service.state_store import StateStore

from .test_real_runner import _factories_with, _make_assets, _seed_active_model, _seed_user

USER = "user-a"
UPLOADED = "2026-05-01T10:00:00.000Z"


class _Immich:
    """Search and previews of one library; ``failing`` maps ids to error codes."""

    def __init__(self, count: int) -> None:
        self.assets = _make_assets(count)
        self.failing: dict[str, str] = {}
        self.search_status = 200

    def post(self, path: str, json: dict, headers: dict) -> httpx.Response:
        after = json.get("createdAfter") or ""
        items = [
            {"id": asset.asset_id, "createdAt": UPLOADED, "checksum": asset.checksum}
            for asset in self.assets
            if after <= UPLOADED
        ]
        return httpx.Response(
            self.search_status, json={"assets": {"items": items, "nextPage": None}}
        )

    def factories(self):
        failing = self.failing

        class _Client(MockImmichClient):
            def get_preview_bytes(self, asset_id):
                if asset_id in failing:
                    raise ImmichClientError("failed", error_code=failing[asset_id])
                return super().get_preview_bytes(asset_id)

        return _factories_with(
            assets=[], classifier_label="sfw", client=_Client(assets=self.assets)
        )


class _Service:
    """One store that is polled; time passes by moving the stored times back."""

    def __init__(self, path) -> None:
        self.cipher = AesGcmCipher(b"k" * 32)
        self.path = path
        self.store = StateStore(path)
        self.store.initialize()
        _seed_user(self.store)
        _seed_active_model(self.store)
        self.scoped.set_categories({"sfw": {"id": "sfw"}})
        self.scoped.set_auto_scan(enabled=True, interval_minutes=30)
        self.scoped.store_api_key(encrypted_key=self.cipher.encrypt(b"key"), label="key")

    @property
    def scoped(self):
        return self.store.with_user(USER)

    def poll(self, immich: _Immich, *, dispatch=None, minutes: int = 30):
        """Let the time pass, poll once and wait for the scan."""
        back = f"-{minutes} minutes"
        for table, columns in (
            ("runs", ("started_at", "ended_at")),
            ("errors", ("at",)),
            ("asset_analysis", ("analyzed_at",)),
            ("user_auto_scan", ("last_run_at",)),
        ):
            for column in columns:
                self.store._conn.execute(
                    f"UPDATE {table} SET {column} = datetime({column}, ?)", (back,)
                )
        self.store._conn.commit()
        [outcome] = auto_scan.coordinator_tick(
            store=self.store,
            cipher=self.cipher,
            immich_client=immich,
            base_url="http://immich.invalid",
            runner_factories=immich.factories(),
            dispatch=dispatch,
            now=datetime.now(UTC),
        )
        for thread in threading.enumerate():
            if thread.name.startswith(f"scan-{USER}-"):
                thread.join(timeout=30)
        return outcome

    def restart(self) -> None:
        self.store.close()
        self.store = StateStore(self.path)
        self.store.initialize()
        self.store.fail_interrupted_runs()

    def statuses(self) -> list[str]:
        return [run["status"] for run in self.scoped.list_runs()]

    def analysed(self) -> int:
        return self.store._conn.execute("SELECT COUNT(*) FROM asset_analysis").fetchone()[0]


@pytest.fixture
def service(tmp_path):
    service = _Service(tmp_path / "state.db")
    yield service
    service.store.close()


def test_one_failed_asset_is_scanned_again(service):
    immich = _Immich(1)
    immich.failing["asset-0"] = "not_found"
    service.poll(immich)
    assert (service.statuses(), service.analysed()) == (["completed"], 0)

    immich.failing.clear()
    service.poll(immich)
    assert (service.statuses(), service.analysed()) == (["completed"] * 2, 1)

    for _ in range(3):
        assert service.poll(immich).submitted_run_id is None


def test_a_failed_scan_is_started_again(service):
    immich = _Immich(30)
    immich.failing.update({a.asset_id: "network_unreachable" for a in immich.assets})
    service.poll(immich)
    assert (service.statuses(), service.analysed()) == (["failed"], 0)

    immich.failing.clear()
    service.poll(immich)
    assert (service.statuses(), service.analysed()) == (["failed", "completed"], 30)
    assert service.poll(immich).submitted_run_id is None


def test_a_scan_cut_off_by_a_restart_is_started_again(service):
    immich = _Immich(3)
    service.poll(
        immich,
        dispatch=lambda store, user: store.with_user(user).start_run(
            dry_run=True, command="scan"
        ),
    )
    service.restart()

    service.poll(immich)

    assert (service.statuses(), service.analysed()) == (["failed", "completed"], 3)
    assert service.poll(immich).submitted_run_id is None


@pytest.mark.parametrize("count", [1, 25])
def test_uploads_that_always_fail_cause_four_more_scans(service, count):
    immich = _Immich(count)
    immich.failing.update({a.asset_id: "not_found" for a in immich.assets})

    started = [
        poll for poll in range(80) if service.poll(immich).submitted_run_id is not None
    ]

    # In half hours: the first scan, the next poll, then 1, 4 and 12 hours later.
    assert started == [0, 1, 2, 8, 24]


def test_a_later_upload_still_takes_the_given_up_ones_along(service):
    immich = _Immich(1)
    immich.failing["asset-0"] = "not_found"
    for _ in range(30):
        service.poll(immich)
    assert service.poll(immich).submitted_run_id is None

    immich.failing.clear()
    immich.assets = _make_assets(2)
    service.poll(immich)
    assert service.analysed() == 2


def test_a_scan_that_is_cut_off_again_and_again_ends_when_it_makes_progress(service):
    """Every restart after some results gives the scan new tries."""
    immich = _Immich(8)

    def analyse_one_and_stop(store, user):
        scoped = store.with_user(user)
        run_id = scoped.start_run(dry_run=True, command="scan")
        asset = immich.assets[service.analysed()]
        scoped.upsert_asset(
            asset_id=asset.asset_id, media_type="image", checksum=asset.checksum
        )
        scoped.record_asset_analysis(
            asset_id=asset.asset_id, analysis={"model_sha256": "a" * 64}
        )
        return run_id

    for done in range(1, 9):
        service.poll(immich, dispatch=analyse_one_and_stop, minutes=60 * 24)
        assert service.analysed() == done
        service.restart()


def test_a_retry_respects_the_daily_limit(service, monkeypatch):
    immich = _Immich(1)
    immich.failing["asset-0"] = "not_found"
    service.poll(immich)
    monkeypatch.setattr(
        scheduler, "_today_start_iso", lambda now=None: "2000-01-01 00:00:00"
    )
    for _ in range(scheduler.DEFAULT_DAILY_QUOTA - 1):
        run_id = service.scoped.start_run(dry_run=True, command="scan")
        service.scoped.finish_run(run_id, status="completed")
    immich.failing.clear()

    assert service.poll(immich, minutes=60).submitted_run_id is None
    assert len(service.statuses()) == scheduler.DEFAULT_DAILY_QUOTA

    monkeypatch.undo()
    service.poll(immich, minutes=60 * 24)
    assert service.analysed() == 1


def test_no_retry_while_immich_does_not_answer(service):
    immich = _Immich(1)
    immich.failing["asset-0"] = "not_found"
    service.poll(immich)
    immich.search_status = 503

    assert service.poll(immich).error_code == "upstream_unreachable"
    assert service.statuses() == ["completed"]
