import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SystemSettingsPanel from "../pages/dashboard/settings/SystemSettingsPanel";

function mockServer(status: number, config: Record<string, unknown> = {}) {
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
    (init?.method ?? "GET") === "GET"
      ? new Response(JSON.stringify(config), { status })
      : new Response("{}", { status: 200 }),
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
    expect(await screen.findByText(/restart the service after you save/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save system settings" }));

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

  it("says that only an admin can see the settings", async () => {
    mockServer(403);
    render(<SystemSettingsPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Only an admin/);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
