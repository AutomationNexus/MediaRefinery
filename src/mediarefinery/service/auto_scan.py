"""Auto-scan polling fallback.

Immich 2.7.5 does not expose outbound webhooks (see
``docs/reference/immich-api-compat.md``), so the service closes the
auto-scan-on-upload gap with scheduled polling: a single in-process
APScheduler coordinator job ticks every minute, walks the set of
users that have opted in, and for each user whose ``interval_minutes``
has elapsed calls Immich ``POST /api/search/metadata`` filtered by
``createdAfter = <last_seen_uploaded_at>``. A new asset id starts a scan
through the existing dispatcher. The scan skips assets that already have
a result for the same checksum and model.

Immich returns the assets of the asked moment too, so the ids seen at
that moment are stored and dropped at the next tick. The stored moment
moves on only when nothing new was found or a scan really started.

A scan that started may still fail, for one asset or as a whole. Every scan
looks at all assets without a result, so nothing has to be polled again: the
stored failures decide when one more scan starts (see ``RETRY_AFTER``).

Privacy / security invariants (threat-model T13, T15):

- The user's stored Immich API key is decrypted into a single local for
  the duration of one tick and rebound to ``None`` in ``finally``. It is
  never logged and never written anywhere else.
- Asset ids that arrive in this tick are not logged; the only audit
  event produced per tick is ``auto_scan.tick`` with counts only
  (no per-asset detail). The dispatched scan run records per-asset
  decisions through the existing scanner / runner pipeline.
- 401 from Immich (API key rejected) in two polls in a row flips
  ``enabled=FALSE`` for the user and stops the per-user retry loop until
  they switch it on again.
- 5xx / network errors leave the stored moment and ``enabled``
  untouched so the next tick retries from there.
"""

from __future__ import annotations

import json
import logging
import sqlite3
from collections.abc import Callable, Collection
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

import httpx

from ..immich import IMMICH_API_KEY_HEADER
from . import runner as _runner
from . import scheduler as _scheduler
from .production import MissingUserApiKey, latest_user_api_key
from .security import AesGcmCipher
from .state_store import StateStore, UserScopedState

if TYPE_CHECKING:
    from .runner import RunnerFactories

log = logging.getLogger("mediarefinery.service.auto_scan")

DEFAULT_INTERVAL_MINUTES = 30
MIN_INTERVAL_MINUTES = 5
MAX_INTERVAL_MINUTES = 1440
COORDINATOR_INTERVAL_SECONDS = 60
MAX_PAGES_PER_TICK = 10
SEARCH_METADATA_PATH = "/api/search/metadata"
# When failed work is tried again, counted from its first failure. After the
# last time it waits for a scan that starts for another reason.
RETRY_AFTER = (
    timedelta(minutes=1),
    timedelta(hours=1),
    timedelta(hours=4),
    timedelta(hours=12),
)


def clamp_interval(value: int) -> int:
    """Clamp interval.

    Parameters
    ----------
    value : int

    Returns
    -------
    int
    """
    return max(MIN_INTERVAL_MINUTES, min(MAX_INTERVAL_MINUTES, int(value)))


@dataclass(frozen=True)
class TickOutcome:
    """One coordinator tick's per-user accounting."""

    user_id: str
    status: str
    new_assets: int
    pages_walked: int
    submitted_run_id: int | None
    error_code: str | None


def _now_utc() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime) -> str:
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_utc(value: str) -> datetime:
    moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


def _is_due(last_run_at: str | None, interval_minutes: int, now: datetime) -> bool:
    if last_run_at is None:
        return True
    try:
        last = _parse_utc(last_run_at)
    except ValueError:
        return True
    return (now - last) >= timedelta(minutes=interval_minutes)


def _retry_is_due(scoped: UserScopedState, now: datetime) -> bool:
    """Return whether failed work waits for a scan.

    Any scan that starts uses up the retry times before it, because it looks at
    every asset without a result.
    """
    last_start, failures = scoped.scan_failures()
    if last_start is None:
        return False
    started = _parse_utc(last_start)
    return any(
        started < _parse_utc(failed_at) + wait <= now
        for failed_at in failures
        for wait in RETRY_AFTER
    )


def _dispatch_scan(
    *,
    store: StateStore,
    user_id: str,
    runner_factories: RunnerFactories | None,
) -> int | None:
    """Start a real scan of the assets that are not analysed yet.

    Returns ``run_id`` or ``None`` if the scan was refused (no model, no API
    key, a running scan, daily limit).
    """
    if not store.with_user(user_id).list_api_keys():
        log.info(
            "auto-scan dispatch skipped",
            extra={"event": "auto_scan.api_key_required", "user_id": user_id},
        )
        return None
    try:
        submitted = _runner.submit_real_scan(
            store=store,
            user_id=user_id,
            factories=runner_factories,
            skip_analysed=True,
        )
    except _scheduler.ScanRejected as exc:
        log.info(
            "auto-scan dispatch rejected",
            extra={
                "event": "auto_scan.dispatch_rejected",
                "user_id": user_id,
                "reason": exc.reason,
            },
        )
        return None
    return submitted.run_id


def _search_metadata_page(
    *,
    base_url: str,
    api_key: str,
    created_after: str | None,
    page: int,
    client: httpx.Client,
    page_size: int = 100,
) -> httpx.Response:
    body: dict[str, Any] = {
        "page": page,
        "size": page_size,
        "withDeleted": False,
        "withExif": False,
        "withPeople": False,
        "withStacked": False,
    }
    if created_after is not None:
        body["createdAfter"] = created_after
    return client.post(
        SEARCH_METADATA_PATH,
        json=body,
        headers={IMMICH_API_KEY_HEADER: api_key},
    )


def _extract_items_and_next(
    payload: Any,
) -> tuple[list[dict[str, Any]], int | None]:
    if not isinstance(payload, dict):
        return [], None
    assets = payload.get("assets")
    if not isinstance(assets, dict):
        return [], None
    items = assets.get("items") or []
    if not isinstance(items, list):
        items = []
    items = [item for item in items if isinstance(item, dict)]
    next_page = assets.get("nextPage")
    if next_page in (None, ""):
        return items, None
    try:
        return items, int(next_page)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return items, None


def _newest_upload(
    items: list[dict[str, Any]], current: str | None, current_ids: Collection[str]
) -> tuple[str | None, set[str]]:
    """Return the latest upload time and the ids uploaded at that time."""
    latest, ids = current, set(current_ids)
    for item in items:
        uploaded_at = item.get("createdAt")
        if not isinstance(uploaded_at, str) or not uploaded_at:
            continue
        if latest is None or uploaded_at > latest:
            latest, ids = uploaded_at, set()
        if uploaded_at == latest:
            ids.add(str(item.get("id")))
    return latest, ids


DispatchScan = Callable[[StateStore, str], int | None]


def run_user_tick(
    *,
    store: StateStore,
    user_id: str,
    cipher: AesGcmCipher,
    immich_client: httpx.Client,
    base_url: str,
    last_seen_uploaded_at: str | None = None,
    last_seen_asset_ids: Collection[str] = (),
    runner_factories: RunnerFactories | None = None,
    dispatch: DispatchScan | None = None,
    now: datetime | None = None,
    max_pages: int = MAX_PAGES_PER_TICK,
) -> TickOutcome:
    """Run one polling tick for one user.

    Decrypts the user's stored API key, walks ``/api/search/metadata``
    pages until exhausted or until ``max_pages`` is reached, and
    dispatches a scan if there is an asset that is neither remembered
    from the last tick nor analysed yet, or if failed work is due again.
    The API key is rebound to ``None`` in the ``finally`` block.
    """
    moment = now or _now_utc()
    now_iso = _iso(moment)
    scoped = store.with_user(user_id)

    api_key: str | None = None
    pages_walked = 0
    new_ids: set[str] = set()
    new_cursor = last_seen_uploaded_at
    new_cursor_ids = set(last_seen_asset_ids)
    submitted_run_id: int | None = None
    status = "ok"
    error_code: str | None = None
    disable = False
    advance_cursor = True

    try:
        api_key = latest_user_api_key(store=store, cipher=cipher, user_id=user_id)
        model_sha256 = store.active_model_sha256()
        page: int | None = 1
        if model_sha256 is None:
            # Nothing can be scanned; the next tick looks again.
            status = "error"
            error_code = "no_active_model"
            page = None
        while page is not None and pages_walked < max_pages:
            try:
                response = _search_metadata_page(
                    base_url=base_url,
                    api_key=api_key,
                    created_after=last_seen_uploaded_at,
                    page=page,
                    client=immich_client,
                )
            except httpx.HTTPError:
                status = "error"
                error_code = "upstream_unreachable"
                break
            pages_walked += 1
            if response.status_code == 401:
                status = "error"
                error_code = "api_key_rejected"
                # Immich may refuse a good key once, for example while it starts.
                disable = scoped.get_auto_scan()["last_error_code"] == error_code
                break
            if response.status_code >= 500:
                status = "error"
                error_code = "upstream_unreachable"
                break
            if response.status_code >= 400:
                status = "error"
                error_code = "upstream_bad_request"
                break
            try:
                payload = response.json()
            except ValueError:
                status = "error"
                error_code = "upstream_invalid_json"
                break
            items, page = _extract_items_and_next(payload)
            new_ids.update(
                str(item.get("id"))
                for item in items
                if str(item.get("id")) not in last_seen_asset_ids
                and not scoped.is_asset_analysed(
                    asset_id=str(item.get("id")),
                    checksum=item.get("checksum"),
                    model_sha256=model_sha256,
                )
            )
            new_cursor, new_cursor_ids = _newest_upload(
                items, new_cursor, new_cursor_ids
            )

        # Pages left over at the cap may hold new assets; the scan looks at all.
        if status == "ok" and (
            new_ids or page is not None or _retry_is_due(scoped, moment)
        ):
            if dispatch is not None:
                submitted_run_id = dispatch(store, user_id)
            else:
                submitted_run_id = _dispatch_scan(
                    store=store,
                    user_id=user_id,
                    runner_factories=runner_factories,
                )
            advance_cursor = submitted_run_id is not None
    except MissingUserApiKey:
        status = "error"
        error_code = "api_key_required"
    finally:
        # Defensive rebind so the local reference goes away ahead of
        # any logging or response-building. See module docstring.
        api_key = None

    scoped.record_auto_scan_tick(
        now_iso=now_iso,
        status=status,
        error_code=error_code,
        last_seen_uploaded_at=new_cursor
        if status == "ok" and advance_cursor
        else None,
        last_seen_asset_ids=new_cursor_ids,
        disable=disable,
    )
    scoped.write_audit(
        action="auto_scan.tick",
        details_json=_audit_details(
            status=status,
            new_assets=len(new_ids),
            pages_walked=pages_walked,
            submitted_run_id=submitted_run_id,
            error_code=error_code,
        ),
    )
    return TickOutcome(
        user_id=user_id,
        status=status,
        new_assets=len(new_ids),
        pages_walked=pages_walked,
        submitted_run_id=submitted_run_id,
        error_code=error_code,
    )


def _audit_details(
    *,
    status: str,
    new_assets: int,
    pages_walked: int,
    submitted_run_id: int | None,
    error_code: str | None,
) -> str:
    return json.dumps(
        {
            "status": status,
            "new_assets": new_assets,
            "pages_walked": pages_walked,
            "run_id": submitted_run_id,
            "error_code": error_code,
        },
        sort_keys=True,
    )


def coordinator_tick(
    *,
    store: StateStore,
    cipher: AesGcmCipher,
    immich_client: httpx.Client,
    base_url: str,
    runner_factories: RunnerFactories | None = None,
    dispatch: DispatchScan | None = None,
    now: datetime | None = None,
) -> list[TickOutcome]:
    """One coordinator pass: iterate enabled users, run due ones."""
    moment = now or _now_utc()
    rows = store.list_enabled_auto_scan()
    outcomes: list[TickOutcome] = []
    for row in rows:
        if store.stopping.is_set():
            break
        interval = clamp_interval(int(row["interval_minutes"]))
        if not _is_due(row["last_run_at"], interval, moment):
            continue
        try:
            outcome = run_user_tick(
                store=store,
                user_id=str(row["user_id"]),
                cipher=cipher,
                immich_client=immich_client,
                base_url=base_url,
                last_seen_uploaded_at=row["last_seen_uploaded_at"],
                last_seen_asset_ids=json.loads(row["last_seen_asset_ids_json"]),
                runner_factories=runner_factories,
                dispatch=dispatch,
                now=moment,
            )
        except sqlite3.Error:
            if store.stopping.is_set():
                break
            log.exception(
                "auto-scan tick database error",
                extra={"event": "auto_scan.db_error", "user_id": row["user_id"]},
            )
            continue
        except Exception:
            # One user's failure must not affect others. Re-raise of
            # SystemExit / KeyboardInterrupt is preserved by Python's
            # default behaviour above the bare Exception clause.
            if store.stopping.is_set():
                break
            log.exception(
                "auto-scan tick failed",
                extra={"event": "auto_scan.tick_failed", "user_id": row["user_id"]},
            )
            continue
        outcomes.append(outcome)
    return outcomes


def make_coordinator_callable(
    *,
    store: StateStore,
    cipher: AesGcmCipher,
    immich_client: httpx.Client,
    base_url: str,
    runner_factories_provider: Callable[[], RunnerFactories | None] | None = None,
) -> Callable[[], None]:
    """Return a no-arg callable suitable for APScheduler.add_job."""

    def _tick() -> None:
        factories = (
            runner_factories_provider() if runner_factories_provider else None
        )
        try:
            coordinator_tick(
                store=store,
                cipher=cipher,
                immich_client=immich_client,
                base_url=base_url,
                runner_factories=factories,
            )
        except sqlite3.ProgrammingError:
            # The store is closed when the service stops during a tick.
            if not store.stopping.is_set():
                raise

    return _tick


__all__ = [
    "COORDINATOR_INTERVAL_SECONDS",
    "DEFAULT_INTERVAL_MINUTES",
    "MAX_INTERVAL_MINUTES",
    "MAX_PAGES_PER_TICK",
    "MIN_INTERVAL_MINUTES",
    "TickOutcome",
    "clamp_interval",
    "coordinator_tick",
    "make_coordinator_callable",
    "run_user_tick",
]
