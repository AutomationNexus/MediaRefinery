import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SystemSettingsPanel from "../pages/dashboard/settings/SystemSettingsPanel";

function mockServer(
  status: number,
  config: Record<string, unknown> = {},
  patch: { status: number; body: unknown } = {
    status: 200,
    body: { restart_required: true },
  },
) {
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
    (init?.method ?? "GET") === "GET"
      ? new Response(JSON.stringify(config), { status })
      : new Response(JSON.stringify(patch.body), { status: patch.status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  document.cookie = "mr_csrf=csrf-token";
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "mr_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("System settings", () => {
  it.each([
    [true, /Demo mode is on/],
    [false, /Demo mode is off/],
  ])("shows demo mode (%s) as information only", async (demo_mode, text) => {
    mockServer(200, { demo_mode });
    render(<SystemSettingsPanel />);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /demo/i })).not.toBeInTheDocument();
  });

  it("saves with the CSRF header, leaves demo mode alone and names the restart", async () => {
    const fetchMock = mockServer(200, { demo_mode: true, login_rate_per_min: 5 });
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));

    expect(await screen.findByRole("status")).toHaveTextContent(/Restart MediaRefinery/);
    const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(patches.map(([url]) => String(url))).toContain(
      "/api/admin/config/login_rate_per_min",
    );
    for (const [url, init] of patches) {
      expect(String(url)).not.toContain("demo_mode");
      expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("csrf-token");
    }
  });

  it("asks for no restart when the server does not", async () => {
    mockServer(200, {}, { status: 200, body: { restart_required: false } });
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/^Saved\.$/);
    expect(screen.queryByText(/restart/i)).not.toBeInTheDocument();
  });

  it("says in words which value the server refused", async () => {
    mockServer(200, {}, {
      status: 422,
      body: { detail: "immich_base_url must be an http or https URL" },
    });
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Immich base URL must be an http or https URL.",
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("says that only an admin can see the settings", async () => {
    mockServer(403);
    render(<SystemSettingsPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Only an admin/);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("System settings saved in part", () => {
  it("says which settings are stored when a later one is refused, and saves again", async () => {
    let refuse = true;
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return new Response("{}", { status: 200 });
      const bad = refuse && String(url).endsWith("trusted_proxies");
      return new Response(
        JSON.stringify(bad ? { detail: "trusted_proxies must be a text" } : { restart_required: true }),
        { status: bad ? 422 : 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<SystemSettingsPanel />);
    const save = await screen.findByRole("button", { name: "Save system settings" });
    await userEvent.click(save);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Trusted proxy IPs (comma-separated) must be a text. The settings before it are saved. Restart MediaRefinery to apply them.",
    );
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(3);

    refuse = false;
    await userEvent.click(save);
    expect(await screen.findByRole("status")).toHaveTextContent(/^Saved\./);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says that nothing was saved when the first setting fails", async () => {
    mockServer(200, {}, { status: 500, body: {} });
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not save Immich base URL. Nothing was saved.",
    );
  });
});

describe("Lost answer to a changed system setting", () => {
  // The server stores the public URL, but its answer does not arrive.
  function loseAnswer(lose: () => Response, reload = 200) {
    let gets = 0;
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") {
        gets += 1;
        const base_url = gets === 1 ? "https://old.invalid" : "https://stored.invalid";
        return new Response(JSON.stringify({ base_url }), { status: gets === 1 ? 200 : reload });
      }
      if (String(url).endsWith("/base_url")) return lose();
      return new Response(JSON.stringify({ restart_required: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
  }
  const noConnection = () => {
    throw new TypeError("Failed to fetch");
  };

  it.each([
    ["no connection", noConnection],
    ["an answer cut off", () => new Response("{", { status: 200 })],
    ["a proxy that gave up", () => new Response("", { status: 504 })],
  ])("says that the result is not known and shows the stored values (%s)", async (_name, lose) => {
    loseAnswer(lose);
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No answer came for Public MediaRefinery URL. It is not known whether it was saved. " +
        "The settings before it are saved. Restart MediaRefinery to apply them. " +
        "The fields show the stored values again. Check them and save once more.",
    );
    expect(screen.getByRole("textbox", { name: "Public MediaRefinery URL" })).toHaveValue(
      "https://stored.invalid",
    );
  });

  it.each([502, 520, 524])("does not say that nothing was saved when the first answer is a proxy's %i", async (status) => {
    mockServer(200, {}, { status, body: {} });
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/^No answer came for Immich base URL\. It is not known/);
    expect(alert).not.toHaveTextContent(/Nothing was saved|before it/);
  });

  it("keeps the form when the stored values cannot be loaded either", async () => {
    loseAnswer(noConnection, 500);
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /The stored values could not be loaded\. Reload the page to see them\.$/,
    );
    expect(screen.getByRole("textbox", { name: "Public MediaRefinery URL" })).toHaveValue(
      "https://old.invalid",
    );
  });
});

describe("Refused system setting", () => {
  it("marks the field and links it to the message", async () => {
    mockServer(200, {}, { status: 422, body: { detail: "immich_base_url must be an http or https URL" } });
    render(<SystemSettingsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Save system settings" }));
    await screen.findByRole("alert");
    const field = screen.getByRole("textbox", { name: "Immich base URL" });
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(/must be an http or https URL/);
    expect(screen.getByRole("textbox", { name: "Public MediaRefinery URL" })).not.toHaveAttribute("aria-invalid");
  });
});
