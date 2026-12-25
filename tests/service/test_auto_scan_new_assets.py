"""When auto-scan starts a scan and when it does not.

Covers:

- Two ticks without a new asset start no scan; a new asset with an old
  date starts one; a refused scan is tried again at the next tick.
- Polling uses the stored API key and goes on after a logout.
- Without an active model the user is skipped.
- Only two refusals of the API key in a row switch auto-scan off.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest

fastapi = pytest.importorskip("fastapi")

# ruff: noqa: E402, F811
from mediarefinery.service import auto_scan as _auto_scan
from mediarefinery.service.app import API_PREFIX
from mediarefinery.service.state_store import StateStore

from .test_auto_scan import (  # noqa: F401
    ALICE_PW,
    _enable,
    _FakeImmich,
    _login,
    _noop_dispatch,
    _resp,
    context,
)


class _Library:
    """Immich search over a list of assets; ``createdAfter`` is inclusive."""

    def __init__(self, *items: dict) -> None:
        self.items = list(items)

    def post(self, path: str, json: dict, headers: dict) -> httpx.Response:
        after = json.get("createdAfter") or ""
        return _resp([i for i in self.items if i["createdAt"] >= after], None)


def _photo(asset_id: str, uploaded: str, taken: str = "2026-05-01T10:00:00.000Z") -> dict:
    return {
        "id": asset_id,
        "createdAt": uploaded,
        "fileCreatedAt": taken,
        "checksum": f"sum-{asset_id}",
    }


@pytest.fixture
def ticker(context):
    """Tick for one user; every tick is a day later, so it is always due."""
    app, cfg, _client = context
    store: StateStore = app.state.store
    store.upsert_user(user_id="user-alice", email="alice@x.invalid")
    _enable(store, app.state.cipher, "user-alice")
    now = datetime(2026, 5, 2, tzinfo=UTC)
    started: list[int] = []

    def _tick(library, *, accept: bool = True):
        nonlocal now
        now += timedelta(days=1)

        def dispatch(_store, _user_id):
            if not accept:
                return None
            started.append(len(started) + 1)
            return started[-1]

        [outcome] = _auto_scan.coordinator_tick(
            store=store,
            cipher=app.state.cipher,
            immich_client=library,
            base_url=cfg.immich_base_url,
            dispatch=dispatch,
            now=now,
        )
        return outcome

    _tick.started = started
    _tick.store = store
    return _tick


def test_ticks_without_a_new_asset_start_no_scan(ticker):
    library = _Library(
        _photo("a", "2026-05-01T10:00:00.000Z"), _photo("b", "2026-05-01T10:00:00.000Z")
    )

    assert ticker(library).new_assets == 2
    assert ticker(library).new_assets == 0
    assert ticker(library).new_assets == 0

    assert ticker.started == [1]


def test_a_new_asset_with_an_old_date_starts_a_scan(ticker):
    library = _Library(_photo("a", "2026-05-01T10:00:00.000Z"))
    ticker(library)
    library.items.append(
        _photo("old", "2026-05-01T10:00:00.000Z", taken="1999-01-01T00:00:00.000Z")
    )

    outcome = ticker(library)

    assert (outcome.new_assets, ticker.started) == (1, [1, 2])
    assert ticker(library).new_assets == 0


def test_a_refused_scan_is_tried_again(ticker):
    library = _Library(_photo("a", "2026-05-01T10:00:00.000Z"))

    assert ticker(library, accept=False).submitted_run_id is None
    assert (
        ticker.store.with_user("user-alice").get_auto_scan()["last_seen_uploaded_at"]
        is None
    )

    assert ticker(library).submitted_run_id == 1


def test_assets_analysed_by_a_manual_scan_start_no_scan(ticker):
    scoped = ticker.store.with_user("user-alice")
    scoped.upsert_asset(asset_id="a", media_type="image", checksum="sum-a")
    scoped.record_asset_analysis(asset_id="a", analysis={"model_sha256": "a" * 64})

    assert ticker(_Library(_photo("a", "2026-05-01T10:00:00.000Z"))).new_assets == 0
    assert ticker.started == []


class _Answers:
    """Immich search that answers with the given status codes."""

    def __init__(self, *codes: int) -> None:
        self.codes = list(codes)

    def post(self, path: str, json: dict, headers: dict) -> httpx.Response:
        code = self.codes.pop(0)
        return _resp([], None) if code == 200 else httpx.Response(code)


@pytest.mark.parametrize(
    ("codes", "enabled"),
    [((401,), True), ((401, 200, 401), True), ((401, 401), False)],
)
def test_two_refusals_in_a_row_switch_auto_scan_off(ticker, codes, enabled):
    answers = _Answers(*codes)
    for _ in codes:
        assert ticker(answers).status in {"ok", "error"}

    settings = ticker.store.with_user("user-alice").get_auto_scan()
    assert settings["enabled"] is enabled
    assert settings["last_error_code"] == "api_key_rejected"


def test_switching_on_again_starts_the_count_again(ticker):
    scoped = ticker.store.with_user("user-alice")
    answers = _Answers(401, 401, 401)
    ticker(answers)
    ticker(answers)
    assert scoped.get_auto_scan()["enabled"] is False

    scoped.set_auto_scan(enabled=True, interval_minutes=30)
    assert scoped.get_auto_scan()["last_error_code"] is None
    ticker(answers)

    assert scoped.get_auto_scan()["enabled"] is True


def test_saving_the_interval_keeps_the_count(ticker):
    scoped = ticker.store.with_user("user-alice")
    answers = _Answers(401, 401)
    ticker(answers)
    scoped.set_auto_scan(enabled=True, interval_minutes=60)
    ticker(answers)

    assert scoped.get_auto_scan()["enabled"] is False


def test_without_a_model_auto_scan_skips(context):
    app, cfg, client = context
    _login(client, "alice@x.invalid", ALICE_PW)
    store: StateStore = app.state.store
    _enable(store, app.state.cipher, "user-alice")
    store._conn.execute("UPDATE model_registry SET active = 0")
    store._conn.commit()
    fake = _FakeImmich([])

    [outcome] = _auto_scan.coordinator_tick(
        store=store,
        cipher=app.state.cipher,
        immich_client=fake,  # type: ignore[arg-type]
        base_url=cfg.immich_base_url,
    )

    assert (outcome.status, outcome.error_code) == ("error", "no_active_model")
    assert outcome.submitted_run_id is None
    assert fake.calls == []
    assert store.with_user("user-alice").list_runs() == []
    settings = store.with_user("user-alice").get_auto_scan()
    assert settings["enabled"] is True
    assert settings["last_seen_uploaded_at"] is None


def test_auto_scan_goes_on_after_logout(context):
    app, cfg, client = context
    csrf = _login(client, "alice@x.invalid", ALICE_PW)
    store: StateStore = app.state.store
    _enable(store, app.state.cipher, "user-alice")
    r = client.post(f"{API_PREFIX}/auth/logout", headers={"X-CSRF-Token": csrf})
    assert r.status_code < 300

    [outcome] = _auto_scan.coordinator_tick(
        store=store,
        cipher=app.state.cipher,
        immich_client=_Library(_photo("a", "2026-05-01T10:00:00.000Z")),
        base_url=cfg.immich_base_url,
        dispatch=_noop_dispatch,
    )

    assert (outcome.status, outcome.new_assets) == ("ok", 1)
    assert store.with_user("user-alice").get_auto_scan()["enabled"] is True


def test_the_shared_client_keeps_no_login_cookie(context):
    app, _cfg, client = context
    _login(client, "alice@x.invalid", ALICE_PW)

    assert len(app.state.immich_client.cookies) == 0


def test_a_database_of_the_previous_release_gets_the_new_columns(tmp_path):
    path = tmp_path / "state.db"
    with StateStore(path) as store:
        store.upsert_user(user_id="u", email="u@x.invalid")
        store.with_user("u").set_auto_scan(enabled=True, interval_minutes=45)
        for column in ("last_seen_uploaded_at", "last_seen_asset_ids_json"):
            store._conn.execute(f"ALTER TABLE user_auto_scan DROP COLUMN {column}")
        store._conn.execute(
            "UPDATE user_auto_scan SET last_seen_taken_at = '2026-05-01T10:00:00Z'"
        )
        store._conn.commit()

    with StateStore(path) as store:
        [row] = store.list_enabled_auto_scan()
        assert row["interval_minutes"] == 45
        assert row["last_seen_uploaded_at"] is None
        assert row["last_seen_asset_ids_json"] == "[]"
