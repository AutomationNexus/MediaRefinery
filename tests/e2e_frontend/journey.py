"""Steps in the browser that more than one test needs."""


def accept_terms_and_sign_in(page, base_url):
    """Take a new install from the terms to the dashboard."""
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
