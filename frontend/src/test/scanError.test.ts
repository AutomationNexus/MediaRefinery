import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { scanErrorMessage } from "../lib/scanError";

describe("scanErrorMessage", () => {
  it.each([
    [409, "no model installed", /^No model is installed yet\. Add a model/],
    [409, "scan already running", /^A scan is already running\./],
    [429, "daily scan quota exceeded", /limit for scans/],
    [503, "scan runner is not configured", /not set up to run scans/],
    [400, "stopping", /is stopping/],
    [403, "csrf check failed", /Reload the page/],
    [502, "upstream Immich unreachable", /Immich could not be reached/],
    [409, "Immich API key required", /Add one in the settings/],
    [500, "scan failed (500)", /^The scan could not be started\./],
  ])("puts %s %s into words", (status, detail, expected) => {
    expect(scanErrorMessage(new ApiError(status, "generic", detail))).toMatch(expected);
  });
});
