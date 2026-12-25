"""When a scan may start: after a restart."""

from __future__ import annotations

import json

import pytest

pytest.importorskip("fastapi")
httpx = pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from mediarefinery.service import auth  # noqa: E402
from mediarefinery.service.app import API_PREFIX, create_app  # noqa: E402
from mediarefinery.service.config import ServiceConfig  # noqa: E402
from mediarefinery.service.security import (  # noqa: E402
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
)

USER = "alice"


@pytest.fixture
def make_app(tmp_path):
    """Build the app again on the same data directory, like a restart."""

    def build():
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
            )
        )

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
