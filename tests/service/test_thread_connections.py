"""The state store under several threads: one connection each, correct results."""

from __future__ import annotations

import asyncio
import sqlite3
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

pytest.importorskip("fastapi")
httpx = pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from mediarefinery.service import auth, scheduler  # noqa: E402
from mediarefinery.service.app import API_PREFIX, create_app  # noqa: E402
from mediarefinery.service.config import ServiceConfig  # noqa: E402
from mediarefinery.service.security import SESSION_COOKIE_NAME  # noqa: E402
from mediarefinery.service.state_store import StateStore  # noqa: E402


@pytest.fixture
def store(tmp_path):
    db = StateStore(tmp_path / "state.db")
    db.initialize()
    db.upsert_user(user_id="alice", email="alice@example.invalid")
    try:
        yield db
    finally:
        db.close()


def _in_thread(fn):
    """Run *fn* in a new thread that has ended when this returns."""
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(fn).result(timeout=30)


def _is_closed(conn: sqlite3.Connection) -> bool:
    try:
        conn.execute("SELECT 1")
    except sqlite3.ProgrammingError:
        return True
    return False


def _app(tmp_path):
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


def test_parallel_requests_each_get_their_own_answer(tmp_path):
    """Two users ask for their account at the same time, many times."""
    app = _app(tmp_path)
    users = ("alice", "bob")

    def sign_in(user_id: str) -> str:
        state = app.state
        session_id = auth.mint_session_id()
        state.store.upsert_user(user_id=user_id, email=f"{user_id}@example.invalid")
        auth.persist_session(
            conn=state.store._conn,
            user_id=user_id,
            session_id=session_id,
            encrypted_token=state.cipher.encrypt(b"not-a-real-token"),
            expires_at=auth.session_expiry(ttl_seconds=3600),
        )
        return state.signer.sign(session_id)

    async def ask() -> list[tuple[str, int, str | None]]:
        answers: list[tuple[str, int, str | None]] = []
        async with app.router.lifespan_context(app):
            cookies = {user_id: sign_in(user_id) for user_id in users}
            transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
            async with httpx.AsyncClient(
                transport=transport, base_url="http://testserver"
            ) as client:

                async def repeat(user_id: str) -> None:
                    headers = {"cookie": f"{SESSION_COOKIE_NAME}={cookies[user_id]}"}
                    for _ in range(20):
                        r = await client.get(f"{API_PREFIX}/me", headers=headers)
                        seen = r.json()["user_id"] if r.status_code == 200 else None
                        answers.append((user_id, r.status_code, seen))

                await asyncio.gather(*(repeat(user_id) for user_id in users * 8))
        return answers

    answers = asyncio.run(ask())
    wrong = [a for a in answers if a[1:] != (200, a[0])]
    assert len(answers) == 320
    assert wrong == []


def test_parallel_first_logins_make_one_admin(tmp_path, monkeypatch):
    """Only one of two first logins at the same moment becomes admin."""

    def login(*, email: str, **_kwargs) -> auth.ImmichLoginResult:
        return auth.ImmichLoginResult(
            user_id=email.partition("@")[0],
            email=email,
            name=None,
            is_admin=False,
            access_token="not-a-real-token",
        )

    count_admins = StateStore.admin_count

    def slow_count(self) -> int:
        count = count_admins(self)
        time.sleep(0.3)
        return count

    monkeypatch.setattr(auth, "proxy_login", login)
    monkeypatch.setattr(StateStore, "admin_count", slow_count)
    with TestClient(_app(tmp_path)) as client, ThreadPoolExecutor(2) as pool:

        def post(user_id: str) -> int:
            body = {"email": f"{user_id}@example.invalid", "password": "not-real"}
            return client.post(f"{API_PREFIX}/auth/login", json=body).status_code

        assert list(pool.map(post, ("alice", "bob"))) == [200, 200]
        users = client.app.state.store.list_users()
    assert [user.is_admin for user in users].count(True) == 1


def test_every_thread_has_its_own_configured_connection(store):
    """Another thread gets another connection with the same settings."""

    def inspect():
        conn = store._conn
        return conn, [
            conn.execute(f"PRAGMA {name}").fetchone()[0]
            for name in ("foreign_keys", "journal_mode", "busy_timeout")
        ]

    main_conn, main_settings = inspect()
    other_conn, other_settings = _in_thread(inspect)
    assert store._conn is main_conn
    assert other_conn is not main_conn
    assert main_settings == other_settings == [1, "wal", 5000]


def test_connections_of_ended_threads_do_not_pile_up(store):
    """A new connection replaces those whose thread is gone."""
    seen = [_in_thread(lambda: store._conn) for _ in range(20)]
    assert all(_is_closed(conn) for conn in seen[:-1])
    assert len(store._connections) == 2  # this thread and the last one


def test_close_closes_the_connections_of_all_threads(store):
    """After close no thread can use the store, and close can be repeated."""
    opened, done = threading.Event(), threading.Event()
    conns = [store._conn]

    def hold() -> None:
        conns.append(store._conn)
        opened.set()
        done.wait(timeout=30)

    thread = threading.Thread(target=hold)
    thread.start()
    try:
        assert opened.wait(timeout=30)
        store.close()
        store.close()
        assert [_is_closed(conn) for conn in conns] == [True, True]
        with pytest.raises(sqlite3.ProgrammingError):
            store.list_users()
    finally:
        done.set()
        thread.join(timeout=30)


def test_close_waits_for_the_running_statement(tmp_path):
    """Closing while other threads use the store ends their work with an error."""
    for n in range(4):
        db = StateStore(tmp_path / f"{n}.db")
        db.initialize()
        db.upsert_user(user_id="alice", email="alice@example.invalid")
        start = threading.Barrier(5)

        def work(db: StateStore = db, start: threading.Barrier = start) -> None:
            scoped = db.with_user("alice")
            start.wait(timeout=30)
            with pytest.raises(sqlite3.ProgrammingError):
                while True:
                    scoped.write_audit(action="work")
                    scoped.list_audit()

        with ThreadPoolExecutor(max_workers=4) as pool:
            running = [pool.submit(work) for _ in range(4)]
            start.wait(timeout=30)
            time.sleep(0.02)
            db.close()
            for future in running:
                future.result(timeout=30)


@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")
@pytest.mark.parametrize("fails", [False, True])
def test_scan_thread_closes_its_connection(store, fails):
    """The connection of a scan ends with the scan, also after an error."""
    used = []

    def runner(state: StateStore, user_id: str, run_id: int) -> None:
        used.append((threading.current_thread(), state._conn))
        if fails:
            raise RuntimeError("scan stopped")

    scheduler.submit_scan(store=store, user_id="alice", runner=runner)
    for thread in threading.enumerate():
        if thread.name.startswith("scan-alice-"):
            thread.join(timeout=30)
    [(thread, conn)] = used
    assert not thread.is_alive()
    assert _is_closed(conn)


def test_failed_write_does_not_block_other_threads(store):
    """A refused write gives the write lock back at once."""
    failed, done = threading.Event(), threading.Event()

    def refused_write() -> None:
        try:
            with pytest.raises(sqlite3.IntegrityError):
                store.with_user("unknown").upsert_asset(asset_id="a", media_type="image")
        finally:
            failed.set()
        done.wait(timeout=30)

    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(refused_write)
        try:
            assert failed.wait(timeout=30)
            store.with_user("alice").upsert_asset(asset_id="a", media_type="image")
        finally:
            done.set()
        future.result(timeout=30)
    assert len(store.with_user("alice").list_assets()) == 1


def test_parallel_read_then_write_sees_every_change(store):
    """Each override reports the value it really replaced, none twice."""
    start = threading.Barrier(4)

    def override(worker: int) -> list[str | None]:
        scoped = store.with_user("alice")
        start.wait(timeout=30)
        return [
            scoped.set_asset_override(asset_id="a", category_id=f"{worker}-{n}")
            for n in range(40)
        ]

    with ThreadPoolExecutor(max_workers=4) as pool:
        before = [value for part in pool.map(override, range(4)) for value in part]

    written = {f"{worker}-{n}" for worker in range(4) for n in range(40)}
    last = store.with_user("alice").get_asset_override("a")
    assert len(before) == len(set(before)) == 160
    assert set(before) == (written - {last}) | {None}


def test_failed_change_of_several_rows_is_undone(store, monkeypatch):
    """An error between two writes leaves nothing behind."""
    scoped = store.with_user("alice")
    scoped.upsert_asset(asset_id="a", media_type="image")

    def broken(**_kwargs):
        raise RuntimeError("stopped in the middle")

    monkeypatch.setattr(scoped, "_sync_asset_event_membership", broken)
    with pytest.raises(RuntimeError, match="in the middle"):
        scoped.record_asset_analysis(asset_id="a", analysis={})
    assert scoped.get_asset_analysis("a") is None
    assert not store._conn.in_transaction


def test_in_memory_store_is_shared_between_threads():
    """All threads see the same in-memory database, two stores do not."""
    with StateStore(":memory:") as first, StateStore(":memory:") as second:
        first.upsert_user(user_id="x", email="x@example.invalid")
        assert [u.user_id for u in _in_thread(first.list_users)] == ["x"]
        assert second.list_users() == []
