import pytest


def _accept_terms_and_sign_in(page, base_url):
    # Not at the top of the file: the normal test run collects it without Playwright.
    from playwright.sync_api import expect

    page.goto(base_url)
    page.get_by_role("checkbox").check()
    page.get_by_role("button", name="Continue").click()
    page.get_by_role("button", name="Record and continue").click()

    expect(page.get_by_role("heading", name="Sign in to MediaRefinery")).to_be_visible()
    page.get_by_label("Email").fill("demo@mediarefinery.invalid")
    page.get_by_label("Password").fill("any-password")
    page.get_by_role("button", name="Sign in").click()

    expect(page.get_by_role("tab", name="Runs")).to_be_visible()


@pytest.mark.playwright
def test_first_login_on_a_new_install_reaches_the_dashboard(page, new_mediarefinery_server):
    """New data folder: accept the terms, sign in, see the dashboard, sign out."""
    from playwright.sync_api import expect

    _accept_terms_and_sign_in(page, new_mediarefinery_server["base_url"])
    expect(page.get_by_text("Signed in as Demo User.")).to_be_visible()

    page.reload()
    expect(page.get_by_role("tab", name="Runs")).to_be_visible()

    page.get_by_role("button", name="Sign out").click()
    expect(page.get_by_role("heading", name="Sign in to MediaRefinery")).to_be_visible()
