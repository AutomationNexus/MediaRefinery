"""Background scan scheduler.

Provides the in-process scheduler primitives used by manual scans and
auto-scan polling:

- per-user concurrency cap (one active scan; ``submit_scan`` raises
  :class:`ScanRejected` with reason ``concurrency_cap`` on duplicate)
- per-user daily quota (default 24 runs per UTC day, configurable, raises
  with reason ``daily_quota``)
- a synthetic scan body that records 2 dry-run actions and a summary,
  proving the HTTP plumbing and isolation invariants without touching
  Immich. Only tests and demo mode use it.

APScheduler is brought in as a dep but the synthetic scanner runs
inline on a daemon thread; the APScheduler import is deferred so the
test suite does not need its time-zone DB at import time.
"""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from weakref import WeakKeyDictionary, WeakSet

from .state_store import StateStore

log = logging.getLogger("mediarefinery.service.scheduler")

DEFAULT_DAILY_QUOTA = 24
# Shorter than the 10 seconds Docker waits before it kills a container.
STOP_TIMEOUT_SECONDS = 5.0

_scan_threads: WeakKeyDictionary[StateStore, WeakSet[threading.Thread]] = (
    WeakKeyDictionary()
)


class ScanRejected(RuntimeError):
    """Represent ScanRejected."""

    def __init__(self, reason: str) -> None:
        """Initialize the instance.

        Parameters
        ----------
        reason : str

        Returns
        -------
        None
        """
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class SubmittedScan:
    """Represent SubmittedScan.

    Attributes
    ----------
    run_id : int
    """

    run_id: int


def _today_start_iso(now: datetime | None = None) -> str:
    # Same text form and time zone as SQLite's CURRENT_TIMESTAMP in started_at.
    now = (now or datetime.now(UTC)).astimezone(UTC)
    return now.strftime("%Y-%m-%d 00:00:00")


def submit_scan(
    *,
    store: StateStore,
    user_id: str,
    runner: Callable[[StateStore, str, int], None],
    daily_quota: int = DEFAULT_DAILY_QUOTA,
) -> SubmittedScan:
    """Submit scan.

    Parameters
    ----------
    store : StateStore
    user_id : str
    runner : Callable[[StateStore, str, int], None]
    daily_quota : int, optional

    Returns
    -------
    SubmittedScan
    """
    scoped = store.with_user(user_id)
    with store.write_transaction():
        if store.stopping.is_set():
            raise ScanRejected("stopping")
        if scoped.has_active_run():
            raise ScanRejected("concurrency_cap")
        if scoped.runs_started_today(since_iso=_today_start_iso()) >= daily_quota:
            raise ScanRejected("daily_quota")
        run_id = scoped.start_run(dry_run=True, command="scan")
        scoped.write_audit(action="scan.start", run_id=run_id)
    thread = threading.Thread(
        target=_run_and_release,
        args=(runner, store, user_id, run_id),
        name=f"scan-{user_id}-{run_id}",
        daemon=True,
    )
    thread.start()
    _scan_threads.setdefault(store, WeakSet()).add(thread)
    return SubmittedScan(run_id=run_id)


def stop_scans(store: StateStore) -> None:
    """End the running scans before the store is closed.

    A scan stops after the asset it works on. One that needs longer than
    ``STOP_TIMEOUT_SECONDS`` is marked as interrupted here and can no longer store anything
    once the store is closed.
    """
    store.stopping.set()
    deadline = time.monotonic() + STOP_TIMEOUT_SECONDS
    threads = list(_scan_threads.get(store, ()))
    for thread in threads:
        thread.join(max(0.0, deadline - time.monotonic()))
    if any(thread.is_alive() for thread in threads):
        store.fail_interrupted_runs()


def _run_and_release(
    runner: Callable[[StateStore, str, int], None],
    store: StateStore,
    user_id: str,
    run_id: int,
) -> None:
    try:
        runner(store, user_id, run_id)
    except sqlite3.ProgrammingError:
        # The store was closed before this scan could stop; see stop_scans.
        if not store.stopping.is_set():
            raise
    finally:
        store.close_thread_connection()


def synthetic_runner(store: StateStore, user_id: str, run_id: int) -> None:
    """Record two dry-run actions and finish the run.

    Only for tests and for demo mode without a model; it stores invented assets.
    """
    scoped = store.with_user(user_id)
    try:
        for asset_id, action_name in (("synthetic-1", "tag"), ("synthetic-2", "tag")):
            scoped.upsert_asset(asset_id=asset_id, media_type="image")
            scoped.record_action(
                run_id=run_id,
                asset_id=asset_id,
                action_name=action_name,
                dry_run=True,
                would_apply=True,
                success=True,
            )
        scoped.write_audit(action="scan.finish", run_id=run_id)
        scoped.finish_run(
            run_id,
            status="completed",
            summary_json=json.dumps({"processed": 2, "synthetic": True}),
        )
    except Exception:  # pragma: no cover - defensive
        scoped.finish_run(run_id, status="failed")
        log.exception("synthetic scan failed", extra={"user_id": user_id, "run_id": run_id})


__all__ = [
    "DEFAULT_DAILY_QUOTA",
    "STOP_TIMEOUT_SECONDS",
    "ScanRejected",
    "SubmittedScan",
    "stop_scans",
    "submit_scan",
    "synthetic_runner",
]
