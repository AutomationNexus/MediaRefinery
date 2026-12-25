import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import { onSessionExpired, unlockLockedFolder } from "../api/client";

type Answer = { status: number; body?: unknown };

// A signed-in admin with everything set up. A test overrides single routes,
// keyed by "METHOD path".
const BASE: Record<string, Answer> = {
  "GET /api/setup/bootstrap": {
    status: 200,
    body: { terms_accepted: true, users_exist: true, admin_present: true, ready: true },
  },
  "GET /api/me": {
    status: 200,
    body: { user_id: "u1", email: "alice@x.invalid", name: "Alice", is_admin: true },
  },
  "GET /api/models": {
    status: 200,
    body: {
      installed: [
        {
          id: 1,
          name: "Demo Model",
          version: "1",
          sha256: "a".repeat(64),
          license: "MIT",
          active: true,
          present_on_disk: true,
        },
      ],
    },
  },
  "GET /api/models/catalog": {
    status: 200,
    body: {
      models: [
        {
          id: "other",
          name: "Other Model",
          kind: "image",
          status: "supported",
          license: "MIT",
          license_url: null,
          size_bytes: 1,
          sha256: "b".repeat(64),
          presets: [],
          installed: false,
          installable: true,
        },
      ],
    },
  },
  "GET /api/me/api-key": {
    status: 200,
    body: { api_keys: [{ id: 1, label: "primary", created_at: "now" }], required_for_scans: true },
  },
  "GET /api/me/categories": {
    status: 200,
    body: {
      categories: {},
      active_model_sha256: "a",
      last_seen_model_sha256: "a",
      needs_reclassify: false,
    },
  },
  "GET /api/scans": {
    status: 200,
    body: { scans: [{ run_id: 7, status: "completed", started_at: null, ended_at: null }] },
  },
  "GET /api/audit": { status: 200, body: { entries: [] } },
};

function mockServer(overrides: Record<string, Answer> = {}) {
  const routes = { ...BASE, ...overrides };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const key = `${(init?.method ?? "GET").toUpperCase()} ${String(url)}`;
      const answer = routes[key] ?? { status: 404 };
      return new Response(JSON.stringify(answer.body ?? {}), {
        status: answer.status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  return routes;
}

beforeEach(() => {
  document.cookie = "mr_csrf=csrf-token";
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "mr_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("Ended session", () => {
  it("goes back to the sign-in when a read answers 401", async () => {
    const routes = mockServer();
    render(<App />);
    await screen.findByRole("tab", { name: "Audit" });

    routes["GET /api/audit"] = { status: 401, body: { detail: "session expired" } };
    routes["GET /api/me"] = { status: 401 };
    await userEvent.click(screen.getByRole("tab", { name: "Audit" }));

    await screen.findByRole("heading", { name: /Sign in to MediaRefinery/ });
    expect(screen.getByRole("status")).toHaveTextContent(/session has ended/);
  });

  it("stays signed in when only one request is refused", async () => {
    const routes = mockServer();
    render(<App />);
    await screen.findByRole("tab", { name: "Audit" });

    routes["GET /api/audit"] = { status: 401 };
    await userEvent.click(screen.getByRole("tab", { name: "Audit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/audit/);
    const meCalls = () =>
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/api/me").length;
    await waitFor(() => expect(meCalls()).toBe(2));
    expect(screen.getByRole("tab", { name: "Audit" })).toBeInTheDocument();
  });

  it("goes back to the sign-in when a change answers 401", async () => {
    const routes = mockServer({
      "POST /api/scans/7/undo": { status: 401, body: { detail: "session revoked" } },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const dialog = await screen.findByRole("dialog");
    routes["GET /api/me"] = { status: 401 };
    await userEvent.click(within(dialog).getByRole("button", { name: "Undo" }));

    await screen.findByRole("heading", { name: /Sign in to MediaRefinery/ });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("goes to the sign-in when the session ends while the page loads", async () => {
    mockServer({ "GET /api/models": { status: 401 } });
    render(<App />);
    await screen.findByRole("heading", { name: /Sign in to MediaRefinery/ });
  });

  it("keeps the session after a wrong Locked Folder PIN", async () => {
    const ended = vi.fn();
    const stop = onSessionExpired(ended);
    const routes = mockServer({
      "POST /api/me/locked-folder/unlock": {
        status: 401,
        body: { detail: "invalid pin" },
      },
    });
    await expect(unlockLockedFolder(7, "0000")).rejects.toThrow("pin");
    expect(ended).not.toHaveBeenCalled();

    routes["POST /api/me/locked-folder/unlock"] = {
      status: 401,
      body: { detail: "no active session" },
    };
    routes["GET /api/me"] = { status: 401 };
    await expect(unlockLockedFolder(7, "0000")).rejects.toThrow("generic");
    await waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
    stop();
  });
});

describe("Errors in dialogs", () => {
  it("shows a failed undo inside its dialog", async () => {
    mockServer({ "POST /api/scans/7/undo": { status: 500 } });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Undo" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/undo failed/);
  });

  it("shows failed model changes inside their dialogs", async () => {
    mockServer({
      "POST /api/models/install": { status: 500 },
      "DELETE /api/models/1": { status: 500 },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("tab", { name: "Models" }));

    await userEvent.click(await screen.findByRole("button", { name: "Install" }));
    let dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("checkbox"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Install" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/Install failed/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.click(await screen.findByRole("button", { name: "Uninstall" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Uninstall" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/Uninstall failed/);
  });
});

describe("Scan start errors", () => {
  it.each([
    ["no model installed", /No model is installed yet.*Add a model in the Models tab/],
    ["scan already running", /^A scan is already running\./],
  ])("shows the server's reason: %s", async (detail, expected) => {
    mockServer({
      "GET /api/me/categories": {
        status: 200,
        body: {
          categories: {},
          active_model_sha256: "a",
          last_seen_model_sha256: "b",
          needs_reclassify: true,
        },
      },
      "POST /api/scans": { status: 409, body: { detail } },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Start re-scan/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
  });
});

describe("Dashboard tabs", () => {
  it("moves with the arrow keys, Home and End", async () => {
    mockServer();
    render(<App />);
    const runs = await screen.findByRole("tab", { name: "Runs" });
    runs.focus();

    const expectSelected = async (name: string) => {
      const tab = screen.getByRole("tab", { name });
      await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"));
      expect(tab).toHaveFocus();
    };
    await userEvent.keyboard("{ArrowRight}");
    await expectSelected("Audit");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await expectSelected("Settings");
    await userEvent.keyboard("{Home}");
    await expectSelected("Runs");
    await userEvent.keyboard("{End}");
    await expectSelected("Settings");
  });
});

describe("No model", () => {
  it("tells a user who is not an admin to ask one, without the wizard", async () => {
    const answers: Record<string, Answer> = {
      ...BASE,
      "GET /api/me": {
        status: 200,
        body: { user_id: "u2", email: "bob@x.invalid", name: "Bob", is_admin: false },
      },
      "GET /api/models": { status: 200, body: { installed: [] } },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const answer = answers[`${init?.method ?? "GET"} ${String(url)}`];
        return new Response(JSON.stringify(answer?.body ?? {}), {
          status: answer?.status ?? 404,
        });
      }),
    );
    render(<App />);
    expect(
      await screen.findByText("No model is installed yet. Ask your administrator to install one."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /install/i })).not.toBeInTheDocument();
  });
});

type Reply = Answer | (() => Answer);

function answering(overrides: Record<string, Reply> = {}) {
  const answers: Record<string, Reply> = { ...BASE, ...overrides };
  const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const reply = answers[`${init?.method ?? "GET"} ${String(url)}`];
    const answer = typeof reply === "function" ? reply() : reply;
    return new Response(JSON.stringify(answer?.body ?? {}), { status: answer?.status ?? 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return answers;
}

describe("Sign-in that the browser does not keep", () => {
  it("says to open the page under its https address", async () => {
    answering({
      "GET /api/me": { status: 401 },
      "POST /api/auth/login": { status: 200 },
    });
    render(<App />);
    await userEvent.type(await screen.findByLabelText("Email"), "alice@x.invalid");
    await userEvent.type(screen.getByLabelText("Password"), "secret");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/https/);
    expect(screen.queryByText("Signed in.")).not.toBeInTheDocument();
  });
});

describe("Sign out that fails", () => {
  it.each([403, 500])("says that the user is still signed in after a %s", async (status) => {
    answering({ "POST /api/auth/logout": { status } });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/still signed in/);
  });

  it("says so on the page without a model too", async () => {
    answering({
      "GET /api/me": {
        status: 200,
        body: { user_id: "u2", email: "bob@x.invalid", name: "Bob", is_admin: false },
      },
      "GET /api/models": { status: 200, body: { installed: [] } },
      "POST /api/auth/logout": { status: 500 },
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/still signed in/);
  });

  it("counts a 401 as signed out", async () => {
    const answers = answering();
    answers["POST /api/auth/logout"] = () => {
      answers["GET /api/me"] = { status: 401 };
      return { status: 401 };
    };
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(
      await screen.findByRole("heading", { name: "Sign in to MediaRefinery" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
  });
});

describe("Ended session notice", () => {
  it("says that unsaved changes are lost", async () => {
    const answers = answering();
    answers["GET /api/scans"] = () => {
      answers["GET /api/me"] = { status: 401 };
      return { status: 401 };
    };
    render(<App />);
    expect(await screen.findByText(/session has ended/)).toHaveTextContent(
      /Unsaved changes are lost/,
    );
  });
});

describe("Start page that cannot be loaded", () => {
  it("says so in words", async () => {
    answering({ "GET /api/me": { status: 502 } });
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/page could not be loaded/);
    expect(screen.queryByText(/me failed/)).not.toBeInTheDocument();
  });
});
