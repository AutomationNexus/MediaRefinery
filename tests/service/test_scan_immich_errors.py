"""How a scan deals with errors from Immich."""

from __future__ import annotations

import json

import pytest

from mediarefinery.immich import (
    ImmichClientConfigurationError,
    ImmichClientError,
    MockImmichClient,
)
from mediarefinery.service.production import MissingUserApiKey
from mediarefinery.service.runner import RunnerFactories, make_real_runner
from mediarefinery.service.state_store import StateStore

from .test_real_runner import _factories_with, _make_assets, _seed_active_model, _seed_user


class _FailingClient(MockImmichClient):
    """Mock client that raises the given error code for some assets."""

    def __init__(self, assets, preview_errors=None, list_error=None):
        super().__init__(assets=assets)
        self._preview_errors = dict(preview_errors or {})
        self._list_error = list_error

    def list_assets(self, *args, **kwargs):
        if self._list_error is not None:
            raise ImmichClientError("listing failed", error_code=self._list_error)
        return super().list_assets(*args, **kwargs)

    def get_preview_bytes(self, asset_id):
        preview = super().get_preview_bytes(asset_id)
        code = self._preview_errors.get(asset_id)
        if code is not None:
            raise ImmichClientError("preview failed", error_code=code)
        return preview


@pytest.fixture
def scan(tmp_path):
    with StateStore(tmp_path / "state.db") as store:
        _seed_user(store)
        _seed_active_model(store)
        scoped = store.with_user("user-a")
        scoped.set_categories({"sfw": {"id": "sfw"}})

        def _scan(factories: RunnerFactories):
            run_id = scoped.start_run(dry_run=True, command="scan")
            make_real_runner(factories)(store, "user-a", run_id)
            run = scoped.get_run(run_id)
            return run["status"], json.loads(run["summary_json"] or "{}"), scoped.list_errors()

        yield _scan


def _scan_client(scan, client):
    return scan(_factories_with(assets=[], classifier_label="sfw", client=client))


def test_one_failing_asset_does_not_stop_the_scan(scan):
    client = _FailingClient(_make_assets(3), {"asset-1": "not_found"})

    status, summary, errors = _scan_client(scan, client)

    assert status == "completed"
    assert (summary["processed"], summary["errors"]) == (2, 1)
    assert "error_code" not in summary
    assert [(e["asset_id"], e["stage"], e["message_code"]) for e in errors] == [
        ("asset-1", "immich", "not_found")
    ]


def test_a_rejected_api_key_stops_the_scan(scan):
    client = _FailingClient(_make_assets(5), {"asset-1": "auth_failed"})

    status, summary, errors = _scan_client(scan, client)

    assert status == "failed"
    assert summary["error_code"] == "immich_auth_failed"
    assert (summary["processed"], summary["errors"]) == (1, 1)
    assert len(errors) == 1
    assert client.preview_requests == ["asset-0", "asset-1"]


def test_twenty_errors_in_a_row_stop_the_scan(scan):
    assets = _make_assets(30)
    client = _FailingClient(
        assets, {a.asset_id: "network_unreachable" for a in assets[1:]}
    )

    status, summary, errors = _scan_client(scan, client)

    assert status == "failed"
    assert summary["error_code"] == "immich_unavailable"
    assert (summary["processed"], summary["errors"]) == (1, 20)
    assert len(errors) == 20


def test_errors_that_are_not_in_a_row_do_not_stop_the_scan(scan):
    assets = _make_assets(40)
    failing = {a.asset_id: "request_failed" for i, a in enumerate(assets) if i != 19}

    status, summary, _ = _scan_client(scan, _FailingClient(assets[:39], failing))

    assert status == "completed"
    assert (summary["processed"], summary["errors"]) == (1, 38)


@pytest.mark.parametrize(
    ("list_error", "expected"),
    [("auth_failed", "immich_auth_failed"), ("request_failed", "immich_unavailable")],
)
def test_a_failed_listing_names_the_reason(scan, list_error, expected):
    status, summary, _ = _scan_client(scan, _FailingClient([], list_error=list_error))

    assert (status, summary["error_code"]) == ("failed", expected)


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (MissingUserApiKey("no key"), "immich_missing_api_key"),
        (
            ImmichClientConfigurationError("no url", error_code="missing_base_url"),
            "immich_missing_base_url",
        ),
        (RuntimeError("private detail"), "internal_error"),
    ],
)
def test_a_failed_setup_names_the_reason_without_details(scan, error, expected):
    def immich_factory(_user_id):
        raise error

    base = _factories_with(assets=[], classifier_label="sfw")
    status, summary, _ = scan(
        RunnerFactories(
            immich_factory=immich_factory,
            classifier_factory=base.classifier_factory,
            config_factory=base.config_factory,
        )
    )

    assert (status, summary["error_code"]) == ("failed", expected)
    assert "private detail" not in json.dumps(summary)
