import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ApiKeyPanel from "../pages/dashboard/settings/ApiKeyPanel";

function mockServer(required = true) {
  const keys = [{ id: 1, label: "primary", created_at: "2026-01-01" }];
  const posts: RequestInit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(init);
        const { api_key } = JSON.parse(init.body as string);
        if (api_key === "bad-key") {
          return new Response('{"detail":"api_key_invalid"}', { status: 400 });
        }
        if (api_key === "no-server") return new Response(null, { status: 503 });
        keys.push({ id: 2, label: "primary", created_at: "2026-02-02" });
        return new Response("{}", { status: 201 });
      }
      return new Response(
        JSON.stringify({ api_keys: keys, required_for_scans: required }),
        { status: 200 },
      );
    }),
  );
  return posts;
}

describe("ApiKeyPanel", () => {
  beforeEach(() => {
    document.cookie = "mr_csrf=csrf-token";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = "mr_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  });

  it("stores a second key with validation and CSRF and shows it as current", async () => {
    const posts = mockServer();
    render(<ApiKeyPanel />);
    await screen.findByText(/stored since 2026-01-01/);

    const input = screen.getByLabelText("New Immich API key");
    await userEvent.type(input, "second-key");
    await userEvent.click(screen.getByRole("button", { name: "Validate and save" }));

    expect(await screen.findByRole("status")).toHaveTextContent("API key saved.");
    await screen.findByText(/stored since 2026-02-02/);
    expect(input).toHaveValue("");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].body as string)).toEqual({
      api_key: "second-key",
      label: "primary",
      validate_api_key: true,
    });
    expect(new Headers(posts[0].headers).get("X-CSRF-Token")).toBe("csrf-token");
  });

  it.each([
    ["bad-key", /could not validate that key/],
    ["no-server", /Could not save the API key/],
  ])("explains why %s was not stored", async (key, message) => {
    mockServer();
    render(<ApiKeyPanel />);
    await screen.findByText(/stored since 2026-01-01/);
    await userEvent.type(screen.getByLabelText("New Immich API key"), key);
    await userEvent.click(screen.getByRole("button", { name: "Validate and save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByText(/stored since 2026-01-01/)).toBeInTheDocument();
  });

  it("asks for no key in demo mode", async () => {
    mockServer(false);
    render(<ApiKeyPanel />);
    await screen.findByText(/demo mode and needs no API key/);
    expect(screen.queryByLabelText("New Immich API key")).not.toBeInTheDocument();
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
    render(<ApiKeyPanel />);
    await userEvent.type(await screen.findByLabelText("New Immich API key"), "some-key");
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Immich did not answer/);
  });
});
