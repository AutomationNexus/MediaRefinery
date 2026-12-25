import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../App";
import Wizard from "../pages/Wizard";

// Catalog returned by the mocked /api/models/catalog.
const CATALOG = {
  models: [
    {
      id: "demo-model",
      name: "Demo Model",
      kind: "image",
      status: "supported",
      license: "Apache-2.0",
      license_url: "https://example.invalid/license",
      size_bytes: 1234567,
      sha256: "abc".repeat(21) + "a", // 64 chars
      presets: [],
      installed: false,
      installable: true,
    },
  ],
};

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function setupFetchMock() {
  const calls: FetchCall[] = [];
  let termsAccepted = false;
  let usersExist = false;
  let authed = false;
  let installedCount = 0;
  let apiKeyCount = 0;

  const handler = async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url.toString();
    calls.push({ url: u, init });
    const method = (init?.method ?? "GET").toUpperCase();

    if (u.endsWith("/api/setup/bootstrap") && method === "GET") {
      return new Response(
        JSON.stringify({
          terms_accepted: termsAccepted,
          users_exist: usersExist,
          admin_present: usersExist,
          ready: termsAccepted && usersExist,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.endsWith("/api/setup/bootstrap") && method === "POST") {
      termsAccepted = true;
      return new Response(
        JSON.stringify({ terms_accepted: true, accepted_at: "now" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.endsWith("/api/auth/login") && method === "POST") {
      authed = true;
      usersExist = true;
      return new Response("{}", { status: 200 });
    }
    if (u.endsWith("/api/me")) {
      if (!authed) return new Response(null, { status: 401 });
      return new Response(
        JSON.stringify({
          user_id: "u1",
          email: "alice@x.invalid",
          name: "Alice",
          is_admin: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.endsWith("/api/models/catalog")) {
      return new Response(JSON.stringify(CATALOG), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.endsWith("/api/models") && method === "GET") {
      const installed =
        installedCount === 0
          ? []
          : [
              {
                id: 1,
                name: "Demo Model",
                version: "demo-model",
                sha256: CATALOG.models[0]!.sha256,
                license: "Apache-2.0",
                active: true,
                present_on_disk: true,
              },
            ];
      return new Response(JSON.stringify({ installed }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.endsWith("/api/models/install") && method === "POST") {
      installedCount += 1;
      return new Response(
        JSON.stringify({
          id: 1,
          model_id: "demo-model",
          name: "Demo Model",
          sha256: CATALOG.models[0]!.sha256,
          active: true,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.endsWith("/api/me/api-key") && method === "GET") {
      const api_keys =
        apiKeyCount === 0
          ? []
          : [{ id: 1, label: "primary", created_at: "now" }];
      return new Response(JSON.stringify({ api_keys, required_for_scans: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.endsWith("/api/me/api-key") && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (!body.validate_api_key || body.api_key !== "valid-api-key") {
        return new Response(JSON.stringify({ detail: "api_key_invalid" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      apiKeyCount += 1;
      return new Response(JSON.stringify({ id: 1, label: body.label }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.endsWith("/api/scans") && method === "POST") {
      return new Response(
        JSON.stringify({ run_id: 42, status: "running" }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  };

  const fetchMock = vi.fn(handler);
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    fetchMock,
    setBootstrap: (v: boolean) => {
      termsAccepted = v;
      usersExist = v;
    },
    setAuthed: (v: boolean) => {
      authed = v;
    },
  };
}

beforeEach(() => {
  document.cookie = "mr_csrf=test-csrf-token";
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.cookie = "mr_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("Wizard — setup phase (App routing)", () => {
  it("renders the welcome step while the terms are not accepted", async () => {
    setupFetchMock();
    render(<App />);
    expect(await screen.findByRole("heading", { name: /Welcome/i })).toBeInTheDocument();
  });

  it("posts /setup/bootstrap with credentials and CSRF header", async () => {
    const { calls } = setupFetchMock();
    render(<App />);
    await screen.findByRole("heading", { name: /Welcome/i });

    // Step 1: consent + Continue
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 2: Record and continue
    fireEvent.click(screen.getByRole("button", { name: /Record and continue/i }));

    await waitFor(() => {
      const post = calls.find(
        (c) =>
          c.url.endsWith("/api/setup/bootstrap") &&
          (c.init?.method ?? "GET") === "POST",
      );
      expect(post).toBeDefined();
      expect(post!.init!.credentials).toBe("include");
      const headers = new Headers(post!.init!.headers);
      expect(headers.get("X-CSRF-Token")).toBe("test-csrf-token");
      const body = JSON.parse(post!.init!.body as string);
      expect(body).toEqual({ accept_terms: true });
    });
  });
});

describe("First sign-in (App routing)", () => {
  it("goes from the terms to the sign-in and on to the next setup step", async () => {
    const { calls } = setupFetchMock();
    render(<App />);
    await screen.findByRole("heading", { name: /Welcome/i });
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await userEvent.click(
      screen.getByRole("button", { name: /Record and continue/i }),
    );

    // No user exists yet: the first sign-in creates the admin.
    await screen.findByRole("heading", { name: /Sign in to MediaRefinery/i });
    await userEvent.type(screen.getByLabelText(/Email/i), "alice@x.invalid");
    await userEvent.type(screen.getByLabelText(/Password/i), "hunter2");
    await userEvent.click(screen.getByRole("button", { name: /Sign in/i }));

    await screen.findByRole("heading", { name: /Choose a classifier model/i });
    const post = calls.find((c) => c.url.endsWith("/api/auth/login"));
    expect(JSON.parse(post!.init!.body as string)).toEqual({
      email: "alice@x.invalid",
      password: "hunter2",
    });
  });

  it("offers a retry when the state cannot be loaded", async () => {
    const { fetchMock } = setupFetchMock();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    render(<App />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Try again/i }));
    expect(
      await screen.findByRole("heading", { name: /Welcome/i }),
    ).toBeInTheDocument();
  });
});

describe("Wizard — install phase (steps 3-8 happy path)", () => {
  it("walks catalog → license → install → api key → scan → done", async () => {
    const fx = setupFetchMock();
    fx.setBootstrap(true);
    fx.setAuthed(true);

    render(<App />);

    // Step 3 — catalog: select the only model and continue.
    await screen.findByRole("heading", { name: /Choose a classifier model/i });
    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 4 — license: install button should not exist yet (we're on
    // license step), but Continue is gated by the accept checkbox.
    await screen.findByRole("heading", { name: /Review licence/i });
    expect(screen.getByText(fx.calls[0]!.url ? CATALOG.models[0]!.sha256 : "")).toBeInTheDocument();
    const cont = screen.getByRole("button", { name: /Continue/i });
    expect(cont).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox"));
    expect(cont).not.toBeDisabled();
    await userEvent.click(cont);

    // Step 5 — install.
    await screen.findByRole("heading", { name: /Install model/i });
    await userEvent.click(screen.getByRole("button", { name: /^Install$/i }));
    await screen.findByText(/Model installed/i);
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 6 — API key.
    await screen.findByRole("heading", { name: /Connect Immich API key/i });
    await userEvent.type(
      screen.getByLabelText(/^Immich API key$/i),
      "valid-api-key",
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Validate and save/i }),
    );
    await screen.findByText(/API key saved/i);
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 7 — scan.
    await screen.findByRole("heading", { name: /Run a first scan/i });
    await userEvent.click(screen.getByRole("button", { name: /Start dry-run scan/i }));
    await screen.findByText(/run #42/i);
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 8 — done.
    await screen.findByRole("heading", { name: /All set/i });

    // Every state-changing fetch sent the CSRF header + credentials.
    const mutations = fx.calls.filter(
      (c) =>
        (c.init?.method ?? "GET") !== "GET" &&
        !c.url.endsWith("/api/setup/bootstrap"),
    );
    expect(mutations.length).toBeGreaterThanOrEqual(2);
    for (const c of mutations) {
      expect(c.init!.credentials).toBe("include");
      const headers = new Headers(c.init!.headers);
      expect(headers.get("X-CSRF-Token")).toBe("test-csrf-token");
    }
  });
});

describe("Wizard — direct mount", () => {
  it("license install is disabled until acceptance checkbox is ticked", async () => {
    setupFetchMock();
    const { rerender } = render(<Wizard phase="install" />);
    // Pick the model.
    await screen.findByRole("heading", { name: /Choose a classifier model/i });
    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));

    await screen.findByRole("heading", { name: /Review licence/i });
    const cont = screen.getByRole("button", { name: /Continue/i });
    expect(cont).toBeDisabled();
    rerender(<Wizard phase="install" />);
  });
});

describe("Wizard — privacy", () => {
  it("never writes wizard state to localStorage or sessionStorage", async () => {
    const fx = setupFetchMock();
    fx.setBootstrap(true);
    fx.setAuthed(true);

    render(<App />);
    await screen.findByRole("heading", { name: /Choose a classifier model/i });
    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await screen.findByRole("heading", { name: /Review licence/i });
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));

    expect(JSON.stringify({ ...localStorage })).toBe("{}");
    expect(JSON.stringify({ ...sessionStorage })).toBe("{}");
  });
});

describe("API key check without an answer from Immich", () => {
  it("does not blame the key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
        init?.method === "POST"
          ? new Response(JSON.stringify({ detail: "api_key_invalid:network_unreachable" }), { status: 400 })
          : new Response(JSON.stringify({ api_keys: [], required_for_scans: true }), { status: 200 }),
      ),
    );
    render(<Wizard phase="install" hasModel />);
    await userEvent.type(await screen.findByLabelText("Immich API key"), "some-key");
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Immich did not answer/);
  });
});

describe("Wizard step that gets an error", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
  });

  it("says in a plain sentence that the model list is missing", async () => {
    render(<Wizard phase="install" />);
    expect(
      await screen.findByText("The model list could not be loaded. Reload the page to try again."),
    ).toBeInTheDocument();
  });

  it("says in a plain sentence that the acceptance is not confirmed", async () => {
    render(<Wizard phase="setup" />);
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: /Continue/i }));
    await userEvent.click(screen.getByRole("button", { name: /Record and continue/i }));
    expect(
      await screen.findByText("MediaRefinery did not confirm your acceptance. Try again in a moment."),
    ).toBeInTheDocument();
  });
});

describe("Key step with a model already there", () => {
  it("offers no way back", async () => {
    render(<Wizard phase="install" hasModel />);
    expect(await screen.findByLabelText("Immich API key")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
  });
});
