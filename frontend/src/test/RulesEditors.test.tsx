import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CategoriesEditor from "../pages/dashboard/CategoriesEditor";
import PoliciesEditor from "../pages/dashboard/PoliciesEditor";

const REFUSAL = "nsfw: threshold must be a number from 0 to 1";

function mockApi() {
  globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const save = init?.method === "PUT";
    return new Response(
      JSON.stringify(save ? { detail: REFUSAL } : { categories: {}, policies: {} }),
      { status: save ? 422 : 200, headers: { "Content-Type": "application/json" } },
    );
  }) as unknown as typeof fetch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("category and policy editors", () => {
  it.each([
    ["categories", CategoriesEditor],
    ["policies", PoliciesEditor],
  ])("shows why the server refused the %s", async (_name, Editor) => {
    mockApi();
    render(<Editor />);
    const save = screen.getByRole("button", { name: /^Save/ });
    await vi.waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(REFUSAL);
  });

  it("adds a category without a threshold, so the one of the model applies", async () => {
    mockApi();
    render(<CategoriesEditor />);
    const add = screen.getByRole("button", { name: "Add category" });
    await vi.waitFor(() => expect(add).toBeEnabled());
    const [id, terms] = screen.getAllByRole("textbox");
    await userEvent.type(id, "beach");
    await userEvent.type(terms, "sand, sea");
    await userEvent.click(add);
    const json = screen.getAllByRole("textbox")[2] as HTMLTextAreaElement;
    expect(JSON.parse(json.value)).toEqual({
      beach: { enabled: true, rules: [{ match_any: ["sand", "sea"] }] },
    });
  });
});
