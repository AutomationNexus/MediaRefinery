"""What happens to a running scan or poll when the service stops."""

from __future__ import annotations

import json
import logging
import threading

import httpx
import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402

from mediarefinery.immich import MockImmichClient  # noqa: E402
from mediarefinery.service import auto_scan, scheduler  # noqa: E402
from mediarefinery.service.app import create_app  # noqa: E402
from mediarefinery.service.config import ServiceConfig  # noqa: E402
from mediarefinery.service.runner import submit_real_scan  # noqa: E402
from mediarefinery.service.state_store import StateStore  # noqa: E402

from .test_real_runner import (  # noqa: E402
    _factories_with,
    _make_assets,
    _seed_active_model,
    _seed_user,
)

USER = "user-a"

pytestmark = pytest.mark.filterwarnings(
    "error::pytest.PytestUnhandledThreadExceptionWarning"
)


class _BlockingClient(MockImmichClient):
    """The second preview waits until the test lets it go on."""

    def __init__(self) -> None:
        super().__init__(assets=_make_assets(5))
        self.reached = threading.Event()
        self.go_on = threading.Event()

    def get_preview_bytes(self, asset_id):
        if len(self.preview_requests) == 1:
            self.reached.set()
            self.go_on.wait(timeout=30)
        return super().get_preview_bytes(asset_id)


@pytest.fixture
def errors():
    """Collect what the service logs as an error."""
    records: list[logging.LogRecord] = []
    handler = logging.Handler(level=logging.ERROR)
    handler.emit = records.append  # type: ignore[method-assign]
    names = ("mediarefinery", "apscheduler")
    for name in names:
        logging.getLogger(name).addHandler(handler)
    yield records
    for name in names:
        logging.getLogger(name).removeHandler(handler)


def _start_scan(app, client: _BlockingClient) -> tuple[int, threading.Thread]:
    store = app.state.store
    _seed_user(store)
    _seed_active_model(store)
    store.with_user(USER).set_categories({"sfw": {"id": "sfw"}})
    run_id = submit_real_scan(
        store=store,
        user_id=USER,
        factories=_factories_with(assets=[], classifier_label="sfw", client=client),
    ).run_id
    [thread] = [
        t for t in threading.enumerate() if t.name == f"scan-{USER}-{run_id}"
    ]
    assert client.reached.wait(timeout=30)
    return run_id, thread


@pytest.fixture
def app(tmp_path):
    return create_app(
        config=ServiceConfig(
            immich_base_url="http://immich.invalid",
            base_url="http://localhost:8080",
            data_dir=tmp_path,
            trusted_proxies=(),
            session_ttl_seconds=3600,
            revalidate_interval_seconds=10_000_000,
            login_rate_per_min=100,
            cookie_secure=False,
            auto_scan_enabled=False,
        )
    )


def _stored_run(app, run_id: int):
    with StateStore(app.state.config.state_db_path) as store:
        scoped = store.with_user(USER)
        failed = [a for a in scoped.list_audit() if a["action"] == "scan.failed"]
        assert [a["run_id"] for a in failed] == [run_id]
        run = scoped.get_run(run_id)
        return run["status"], json.loads(run["summary_json"])


def test_shutdown_ends_a_scan_after_its_current_asset(app, errors):
    client = _BlockingClient()
    with TestClient(app):
        run_id, thread = _start_scan(app, client)
        threading.Timer(0.3, client.go_on.set).start()

    assert not thread.is_alive()
    status, summary = _stored_run(app, run_id)
    assert (status, summary["error_code"], summary["processed"]) == (
        "failed",
        "interrupted",
        2,
    )
    assert errors == []


def test_shutdown_does_not_wait_longer_than_the_limit(app, errors, monkeypatch):
    monkeypatch.setattr(scheduler, "STOP_TIMEOUT_SECONDS", 0.2)
    client = _BlockingClient()
    with TestClient(app):
        run_id, thread = _start_scan(app, client)

    assert thread.is_alive()
    client.go_on.set()
    thread.join(timeout=30)
    assert _stored_run(app, run_id) == ("failed", {"error_code": "interrupted"})
    assert errors == []


def test_no_scan_starts_while_the_service_stops(tmp_path):
    with StateStore(tmp_path / "state.db") as store:
        _seed_user(store)
        scheduler.stop_scans(store)
        with pytest.raises(scheduler.ScanRejected):
            scheduler.submit_scan(
                store=store, user_id=USER, runner=scheduler.synthetic_runner
            )
        assert store.with_user(USER).list_runs() == []


def test_a_poll_during_shutdown_logs_no_error(app, errors):
    class _StopsMeanwhile:
        def post(self, *_args, **_kwargs) -> httpx.Response:
            scheduler.stop_scans(store)
            store.close()
            return httpx.Response(200, json={"assets": {"items": []}})

    with TestClient(app):
        store = app.state.store
        _seed_user(store)
        _seed_active_model(store)
        scoped = store.with_user(USER)
        scoped.set_auto_scan(enabled=True, interval_minutes=30)
        scoped.store_api_key(encrypted_key=app.state.cipher.encrypt(b"key"), label="key")
        poll = auto_scan.make_coordinator_callable(
            store=store,
            cipher=app.state.cipher,
            immich_client=_StopsMeanwhile(),
            base_url="http://immich.invalid",
        )
        poll()
        poll()

    assert errors == []
