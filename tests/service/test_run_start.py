"""When a scan may start: after a restart, within the daily limit, one at a time."""

from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest

pytest.importorskip("fastapi")
httpx = pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from mediarefinery.service import auth, scheduler  # noqa: E402
from mediarefinery.service.app import API_PREFIX, create_app  # noqa: E402
from mediarefinery.service.config import ServiceConfig  # noqa: E402
from mediarefinery.service.security import (  # noqa: E402
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
)
from mediarefinery.service.state_store import UserScopedState  # noqa: E402

USER = "alice"


@pytest.fixture
def make_app(tmp_path):
    """Build the app again on the same data directory, like a restart."""

    def build():
        app = create_app(
            config=ServiceConfig(
                immich_base_url="http://immich.invalid",
                base_url="http://localhost:8080",
                data_dir=tmp_path,
                trusted_proxies=(),
                session_ttl_seconds=3600,
                revalidate_interval_seconds=10_000_000,
                login_rate_per_min=100,
                cookie_secure=False,
            )
        )
        app.state.allow_stand_in_scan = True
        return app

    return build


def _sign_in(client: TestClient) -> dict[str, str]:
    """Create a session for the user and return the CSRF header."""
    state = client.app.state
    session_id = auth.mint_session_id()
    state.store.upsert_user(user_id=USER, email="alice@example.invalid")
    auth.persist_session(
        conn=state.store._conn,
        user_id=USER,
        session_id=session_id,
        encrypted_token=state.cipher.encrypt(b"not-a-real-token"),
        expires_at=auth.session_expiry(ttl_seconds=3600),
    )
    client.cookies.set(SESSION_COOKIE_NAME, state.signer.sign(session_id))
    client.cookies.set(CSRF_COOKIE_NAME, "csrf")
    return {"X-CSRF-Token": "csrf"}


def test_restart_ends_an_interrupted_scan(make_app):
    """A scan cut off by a restart is failed, and the next one may start."""
    with TestClient(make_app()) as client:
        _sign_in(client)
        scoped = client.app.state.store.with_user(USER)
        done = scoped.start_run(dry_run=True, command="scan")
        scoped.finish_run(done, status="completed", summary_json="{}")
        cut_off = scoped.start_run(dry_run=True, command="scan")

    with TestClient(make_app()) as client:
        headers = _sign_in(client)
        run = client.get(f"{API_PREFIX}/scans/{cut_off}").json()
        assert run["status"] == "failed"
        assert run["ended_at"] is not None
        assert json.loads(run["summary_json"]) == {"error_code": "interrupted"}
        assert client.get(f"{API_PREFIX}/scans/{done}").json()["status"] == "completed"

        audit = client.get(f"{API_PREFIX}/audit").json()["entries"]
        failed = [entry["run_id"] for entry in audit if entry["action"] == "scan.failed"]
        assert failed == [cut_off]

        assert client.post(f"{API_PREFIX}/scans", headers=headers).status_code == 202


def _wait_for_scans() -> None:
    for thread in threading.enumerate():
        if thread.name.startswith(f"scan-{USER}-"):
            thread.join(timeout=30)


def test_the_25th_scan_of_a_day_is_refused(make_app):
    """24 scans a day are accepted; those of the day before do not count."""
    with TestClient(make_app()) as client:
        headers = _sign_in(client)
        store = client.app.state.store
        store.with_user(USER).finish_run(
            store.with_user(USER).start_run(dry_run=True, command="scan"),
            status="completed",
        )
        store._conn.execute("UPDATE runs SET started_at = date('now', '-1 day') || ' 23:59:59'")
        store._conn.commit()

        answers = []
        for _ in range(25):
            answers.append(client.post(f"{API_PREFIX}/scans", headers=headers))
            _wait_for_scans()
        assert [r.status_code for r in answers] == [202] * 24 + [429]
        assert answers[-1].json()["detail"] == "daily scan quota exceeded"
        assert len(client.get(f"{API_PREFIX}/scans").json()["scans"]) == 25


def test_the_day_of_the_limit_is_the_utc_day():
    """The start of the day has the form and the time zone of stored times."""
    now = datetime(2026, 3, 1, 1, 30, tzinfo=timezone(timedelta(hours=5)))
    assert scheduler._today_start_iso(now) == "2026-02-28 00:00:00"


def test_two_requests_at_once_start_one_scan(make_app, monkeypatch):
    """Of two start requests at the same moment one is told a scan runs."""
    finish = threading.Event()
    is_active = UserScopedState.has_active_run

    def slow_check(self) -> bool:
        active = is_active(self)
        time.sleep(0.3)
        return active

    def wait_runner(store, user_id: str, run_id: int) -> None:
        finish.wait(timeout=30)
        store.with_user(user_id).finish_run(run_id, status="completed")

    monkeypatch.setattr(UserScopedState, "has_active_run", slow_check)
    monkeypatch.setattr(scheduler, "synthetic_runner", wait_runner)
    with TestClient(make_app()) as client, ThreadPoolExecutor(2) as pool:
        headers = _sign_in(client)

        def start(_: int) -> int:
            return client.post(f"{API_PREFIX}/scans", headers=headers).status_code

        try:
            assert sorted(pool.map(start, range(2))) == [202, 409]
        finally:
            finish.set()
            _wait_for_scans()
        assert len(client.app.state.store.with_user(USER).list_runs()) == 1
