import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import RunDetail from "../pages/dashboard/RunDetail";

function renderRun(summary_json: string | null, actions: unknown[] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          run_id: 7,
          status: "failed",
          started_at: null,
          ended_at: null,
          summary_json,
          actions,
        }),
        { status: 200 },
      ),
    ),
  );
  render(<RunDetail runId={7} onBack={() => {}} />);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Run detail", () => {
  it("does not call an action done that was only recorded", async () => {
    const action = { action_name: "add_tag", success: true, error_code: null };
    renderRun(null, [
      { ...action, asset_id: "a1", dry_run: true },
      { ...action, asset_id: "a2", dry_run: false },
    ]);
    expect(await screen.findByRole("row", { name: /a1 only recorded/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /a2 ok/ })).toBeInTheDocument();
  });

  it.each([
    ['{"error": "immich_auth_failed"}', /did not accept the API key/],
    ['{"error_code": "interrupted"}', /run was interrupted/],
    ['{"error_code": "immich_unavailable"}', /Check that Immich is running/],
    ['{"error_code": "internal_error"}', /went wrong inside MediaRefinery/],
    ['{"error_code": "immich_missing_base_url"}', /Ask your administrator to set it/],
    ['{"error": "disk_full"}', /^The run failed: disk_full$/],
  ])("shows why a run failed: %s", async (summary, expected) => {
    renderRun(summary);
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it.each([[null], ["not json"], ["null"], ['{"processed": 3}']])(
    "shows no reason for the summary %s",
    async (summary) => {
      renderRun(summary);
      expect(await screen.findByText("This run recorded no actions.")).toBeInTheDocument();
      expect(screen.queryByText(/run failed/)).not.toBeInTheDocument();
    },
  );
});

describe("Run detail advice", () => {
  it.each([
    "immich_auth_failed",
    "immich_missing_api_key",
    "immich_network_unreachable",
    "immich_request_failed",
    "immich_unavailable",
    "internal_error",
    "interrupted",
  ])("points to auto-scan, not to a scan button: %s", async (code) => {
    renderRun(JSON.stringify({ error_code: code }));
    expect(await screen.findByText(/auto-scan \(Settings tab\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/start a new scan\./i)).not.toBeInTheDocument();
  });
});

describe("Run detail after an undo", () => {
  it("shows a reverted action as undone, not as failed", async () => {
    renderRun(null, [
      { action_name: "add_tag", asset_id: "a1", success: false, dry_run: false, error_code: "reverted" },
    ]);
    expect(await screen.findByRole("row", { name: /a1 undone/ })).toBeInTheDocument();
    expect(screen.queryByText(/reverted|failed/)).not.toBeInTheDocument();
  });
});

describe("Run detail action errors", () => {
  it.each([
    ["tag_action_failed", "The tag could not be added."],
    ["something_new", "The action did not work."],
  ])("puts %s into words", async (error_code, text) => {
    renderRun(null, [{ action_name: "add_tag", asset_id: "a1", success: false, error_code }]);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText(error_code)).not.toBeInTheDocument();
  });
});

describe("Run detail reason", () => {
  it("is announced", async () => {
    renderRun('{"error_code": "interrupted"}');
    expect(await screen.findByRole("alert")).toHaveTextContent(/interrupted/);
  });
});

describe("Run detail that cannot be loaded", () => {
  it("says so in a plain sentence", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    render(<RunDetail runId={7} onBack={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^The run could not be loaded\. Go back and open it again\.$/,
    );
  });
});
