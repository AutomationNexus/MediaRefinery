import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import colors from "tailwindcss/colors";
import UnlockPanel from "../pages/dashboard/settings/UnlockPanel";

const RUN = {
  run_id: 1,
  status: "completed",
  started_at: "2026-05-01T10:00:00Z",
  ended_at: "2026-05-01T10:00:30Z",
};

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrastWithWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);

describe("UnlockPanel", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("gives the confirm button a contrast of at least 4.5:1", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const body = String(input).includes("/scans/1")
        ? {
            ...RUN,
            summary_json: null,
            actions: [
              {
                action_name: "move_to_locked_folder",
                asset_id: "asset-1",
                dry_run: false,
                success: true,
                error_code: null,
              },
            ],
          }
        : { scans: [RUN] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    render(<UnlockPanel />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Reverse Locked-Folder moves" }),
    );
    await screen.findByLabelText("Locked Folder PIN");
    const button = screen
      .getAllByRole("button")
      .find((b) => b.classList.contains("text-white"));
    expect(button).toBeDefined();

    // Normal, hover and dark mode: every amber background carries white text.
    const shades = [...button!.className.matchAll(/bg-amber-(\d+)/g)].map(
      (m) => colors.amber[m[1] as unknown as keyof typeof colors.amber],
    );
    expect(shades.length).toBeGreaterThan(0);
    for (const shade of shades) {
      expect(contrastWithWhite(shade)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
