"""No screen may break a WCAG 2.1 AA rule that axe can check.

The built dashboard runs against the real server in demo mode. The demo has
almost no data, so the lists get their rows from ``FAKE_API``; a screen can
replace an answer, for example to show an error. Each screen is opened once and
checked in both themes at the three widths of the design contract. Theme and
width are pure CSS here, so the page needs no reload in between.

What axe could not decide by itself ("incomplete") fails no test. It is printed
to the log, also when the test passes, so that a person can look at it.
"""

import json
import re
from collections import defaultdict

import pytest

pytestmark = pytest.mark.playwright

WIDTHS = [(1440, 900), (1024, 768), (390, 844)]
THEMES = {"light": "rgb(248, 250, 252)", "dark": "rgb(15, 23, 42)"}
AXE_OPTIONS = {
    "runOnly": {"type": "tag", "values": ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]},
}

ANALYSIS = {
    "primary_category_id": "documents",
    "media_kind": "image",
    "mime_type": "image/jpeg",
    "safety_label": "sfw",
    "safety_confidence": 0.91,
    "review_needed": True,
    "sfw_facets": [],
    "custom_categories": [],
    "review_queues": ["low_confidence"],
    "people_count": 2,
    "quality_flags": ["blurry"],
    "duplicate_key": None,
    "document_type": "receipt",
    "ocr_available": True,
    "event_key": "2026-05-01",
}
ASSET = {
    "asset_id": "00000000-0000-4000-8000-000000000001",
    "media_type": "image",
    "last_action": "add_to_review_album",
    "last_run_id": 1,
    "last_seen_category": "documents",
    "analysis": ANALYSIS,
    "event_id": "e1",
    "event_title": "Day at the lake",
    "can_override": True,
    "search_source": "metadata",
    "search_score": 0.5,
}
RUN = {
    "run_id": 1,
    "status": "completed",
    "started_at": "2026-05-01 10:00:00",
    "ended_at": "2026-05-01 10:00:30",
}
EVENT = {
    "event_id": "e1",
    "auto_key": "2026-05-01",
    "title": "Day at the lake",
    "status": "active",
    "sort_at": "2026-05-01",
    "source": {"day": "2026-05-01", "place": "Lake"},
    "asset_count": 1,
}


def _action(name, *, success, error_code=None):
    return {
        "action_name": name,
        "asset_id": ASSET["asset_id"],
        "dry_run": False,
        "success": success,
        "error_code": error_code,
    }


# Path of the API -> (status, body). Everything else comes from the server.
FAKE_API = {
    "/api/scans": (200, {"scans": [RUN, {**RUN, "run_id": 2, "status": "failed"}]}),
    "/api/scans/1": (
        200,
        {
            **RUN,
            "summary_json": json.dumps({"error": "unauthorized"}),
            "actions": [
                _action("move_to_locked_folder", success=True),
                _action("add_to_review_album", success=False, error_code="forbidden"),
            ],
        },
    ),
    "/api/audit": (
        200,
        {
            "entries": [
                {
                    "id": n,
                    "at": "2026-05-01 10:00:00",
                    "action": "scan.start",
                    "target_asset_id": ASSET["asset_id"],
                    "run_id": 1,
                }
                for n in range(30)
            ]
        },
    ),
    "/api/me/assets": (
        200,
        {
            "assets": [ASSET, {**ASSET, "asset_id": "asset-2", "analysis": None}],
            "next_cursor": "next",
            "search_mode": "metadata",
            "search_source": "metadata",
            "search_unavailable_reason": None,
        },
    ),
    f"/api/me/assets/{ASSET['asset_id']}": (
        200,
        {
            "asset": ASSET,
            "analysis": {
                "ocr": {"text": "Total 12.00"},
                "document": {"reasons": ["has_total"]},
            },
        },
    ),
    "/api/me/events": (
        200,
        {"events": [EVENT, {**EVENT, "event_id": "e2", "title": "Walk"}]},
    ),
    "/api/me/events/e1": (200, {"event": EVENT, "assets": [ASSET], "next_cursor": None}),
}
FAILED = (500, {"detail": "Something went wrong"})


@pytest.fixture
def assert_accessible(capfd):
    """Return the check of a page; it prints past the capture of pytest."""

    def _check(page):
        violations, incomplete = _run_axe(page)
        with capfd.disabled():
            for (rule, target), places in incomplete.items():
                print(f"\naxe incomplete: {rule}: {target} ({', '.join(places)})")
        assert not violations, "\n".join(violations)

    return _check


@pytest.fixture
def show(browser, signed_in_server):
    """Return a function that opens the dashboard with some answers replaced."""
    contexts = []

    def _show(*, signed_in=True, api=None):
        state = signed_in_server["storage_state"] if signed_in else None
        context = browser.new_context(storage_state=state)
        contexts.append(context)
        answers = {**FAKE_API, **(api or {})}

        def answer(route):
            path = re.sub(r"^https?://[^/]+|\?.*$", "", route.request.url)
            if path not in answers:
                route.continue_()
                return
            status, body = answers[path]
            route.fulfill(status=status, json=body)

        context.route("**/api/**", answer)
        page = context.new_page()
        page.goto(signed_in_server["base_url"])
        return page

    yield _show
    for context in contexts:
        context.close()


def _run_axe(page):
    """Check the page as it is now, in both themes and at every width."""
    from axe_playwright_python.sync_playwright import Axe

    violations = []
    incomplete = defaultdict(list)
    for theme, background in THEMES.items():
        page.emulate_media(color_scheme=theme)
        shown = page.evaluate("getComputedStyle(document.body).backgroundColor")
        assert shown == background, f"the {theme} theme is not active"
        for width, height in WIDTHS:
            page.set_viewport_size({"width": width, "height": height})
            result = Axe().run(page, options=AXE_OPTIONS).response
            assert result["passes"], "axe checked nothing"
            violations += [
                f"{theme} {width}: {rule['id']}: {node['target']}\n    {node['failureSummary']}"
                for rule in result["violations"]
                for node in rule["nodes"]
            ]
            for rule in result["incomplete"]:
                for node in rule["nodes"]:
                    incomplete[rule["id"], str(node["target"])].append(f"{theme} {width}")
    return violations, incomplete


def _open_tab(page, name):
    page.get_by_role("tab", name=name).click()


def test_terms(show, assert_accessible):
    """First start: the terms, and the step after them when saving fails."""
    page = show(
        signed_in=False,
        api={"/api/setup/bootstrap": (200, {"terms_accepted": False, "ready": False})},
    )
    page.get_by_role("checkbox").wait_for()
    assert_accessible(page)

    page.get_by_role("checkbox").check()
    page.get_by_role("button", name="Continue").click()
    page.route("**/api/setup/bootstrap", lambda route: route.fulfill(status=500, json={}))
    page.get_by_role("button", name="Record and continue").click()
    page.get_by_role("alert").wait_for()
    assert_accessible(page)


def test_login(show, assert_accessible):
    """The sign-in page, empty and after a wrong password."""
    page = show(signed_in=False, api={"/api/auth/login": (401, {"detail": "invalid"})})
    page.get_by_label("Email").wait_for()
    assert_accessible(page)

    page.get_by_label("Email").fill("user@example.com")
    page.get_by_label("Password").fill("wrong")
    page.get_by_role("button", name="Sign in").click()
    page.get_by_role("alert").wait_for()
    assert_accessible(page)


def test_server_not_reachable(show, assert_accessible):
    """The page shown when the first request fails."""
    page = show(api={"/api/setup/bootstrap": FAILED})
    page.get_by_role("alert").wait_for()
    assert_accessible(page)


def test_no_model_for_a_user(show, assert_accessible):
    """A user who is no admin, while no model is installed."""
    me = {"user_id": "u", "email": "user@example.com", "name": "User", "is_admin": False}
    page = show(api={"/api/me": (200, me), "/api/models": (200, {"installed": []})})
    page.get_by_role("button", name="Sign out").wait_for()
    assert_accessible(page)


def test_install_wizard(show, assert_accessible):
    """Choose a model, read its license, and see the download fail."""
    page = show(
        api={"/api/models": (200, {"installed": []}), "/api/models/install": FAILED}
    )
    page.get_by_role("radio").first.check()
    assert_accessible(page)

    page.get_by_role("button", name="Continue").click()
    page.get_by_role("checkbox").check()
    assert_accessible(page)

    page.get_by_role("button", name="Continue").click()
    page.get_by_role("button", name="Install").click()
    page.get_by_role("alert").wait_for()
    assert_accessible(page)


def test_api_key_wizard(show, assert_accessible):
    """The API key step, after the server refused the key."""
    page = show(
        api={
            "/api/models": (200, {"installed": [{"active": True, "present_on_disk": True}]}),
            "/api/me/api-key": (200, {"required_for_scans": True, "api_keys": []}),
        }
    )
    page.get_by_role("textbox", name="API key").fill("not-a-real-key")
    page.route("**/api/me/api-key", lambda route: route.fulfill(status=500, json={}))
    page.get_by_role("button", name="Validate and save").click()
    page.get_by_role("alert").wait_for()
    assert_accessible(page)


def test_runs(show, assert_accessible):
    """The list of runs and one run with its errors."""
    page = show()
    page.get_by_role("cell", name="#1").wait_for()
    assert_accessible(page)

    page.get_by_role("button", name="Open").first.click()
    page.get_by_role("cell", name="move_to_locked_folder").wait_for()
    assert_accessible(page)


def test_open_dialog(show, assert_accessible):
    """The question before an undo, and the error of a failed undo."""
    page = show(api={"/api/scans/1/undo": FAILED})
    page.get_by_role("button", name="Undo").first.click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_role("heading").wait_for()
    assert_accessible(page)

    dialog.get_by_role("button", name="Undo").click()
    dialog.get_by_role("alert").wait_for()
    assert_accessible(page)


def test_loading_a_list_fails(show, assert_accessible):
    """A tab that shows an error in place of its list."""
    page = show(api={"/api/scans": FAILED})
    page.get_by_role("alert").wait_for()
    assert_accessible(page)


def test_changed_model_notice(show, assert_accessible):
    """The notice that a new model asks for a new scan."""
    answer = {"categories": {}, "needs_reclassify": True}
    page = show(api={"/api/me/categories": (200, answer)})
    page.get_by_role("heading", name="Active model has changed").wait_for()
    assert_accessible(page)


def test_audit(show, assert_accessible):
    """The audit log with more than one page."""
    page = show()
    _open_tab(page, "Audit")
    page.get_by_role("cell", name="scan.start").first.wait_for()
    assert_accessible(page)


def test_assets(show, assert_accessible):
    """The assets with the details of one of them open."""
    page = show()
    _open_tab(page, "Assets")
    page.get_by_role("button", name="Details").first.click()
    page.get_by_text("Total 12.00").wait_for()
    assert_accessible(page)


def test_events(show, assert_accessible):
    """The events with one of them open, and the questions before a change."""
    page = show()
    _open_tab(page, "Events")
    page.get_by_role("button", name="Day at the lake").click()
    page.get_by_role("heading", name="Day at the lake").wait_for()
    assert_accessible(page)

    def check_dialog(button, title):
        page.get_by_role("button", name=button, exact=True).click()
        dialog = page.get_by_role("dialog", name=title)
        dialog.get_by_role("heading").wait_for()
        assert_accessible(page)
        dialog.get_by_role("button", name="Cancel").click()
        dialog.wait_for(state="detached")

    page.get_by_label("Merge another event into this one").select_option("Walk")
    check_dialog("Merge", "Merge these events?")
    check_dialog("Remove", "Remove this asset from the event?")
    check_dialog("Reset automatic grouping", "Reset automatic grouping?")


def test_models(show, assert_accessible):
    """The models, and the questions before an install and an uninstall."""
    page = show()
    _open_tab(page, "Models")
    install = page.get_by_role("button", name="Install", exact=True).first
    install.wait_for()
    assert_accessible(page)

    install.click()
    page.get_by_role("dialog").get_by_role("heading").wait_for()
    assert_accessible(page)
    page.keyboard.press("Escape")
    page.get_by_role("dialog").wait_for(state="detached")

    page.get_by_role("button", name="Uninstall", exact=True).first.click()
    page.get_by_role("dialog", name="Uninstall").get_by_role("heading").wait_for()
    assert_accessible(page)


def test_settings(show, assert_accessible):
    """The settings, and the two dialogs that ask for a text."""
    page = show()
    _open_tab(page, "Settings")
    unlock = page.get_by_role("button", name="Reverse Locked-Folder moves")
    unlock.wait_for()
    assert_accessible(page)

    unlock.click()
    page.get_by_role("textbox", name="Locked Folder PIN").wait_for()
    assert_accessible(page)
    page.keyboard.press("Escape")

    page.get_by_role("button", name="Delete my account").click()
    page.get_by_role("dialog").get_by_role("heading").wait_for()
    assert_accessible(page)
