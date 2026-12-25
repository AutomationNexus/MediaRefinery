import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import RunDetail from "../pages/dashboard/RunDetail";

function renderRun(summary_json: string | null) {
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
          actions: [],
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
  it.each([
    ['{"error": "immich_auth_failed"}', /did not accept the API key/],
    ['{"error_code": "interrupted"}', /run was interrupted/],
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
