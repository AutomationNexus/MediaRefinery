import { ApiError } from "../api/client";
import { t } from "./i18n";

// What the server answers when a scan cannot be started.
const REASONS: Record<string, string> = {
  "no model installed": "scan.error.no_model",
  "scan already running": "scan.error.running",
  "daily scan quota exceeded": "scan.error.quota",
  "scan runner is not configured": "scan.error.not_configured",
  stopping: "scan.error.stopping",
  "csrf check failed": "scan.error.csrf",
  "upstream Immich unreachable": "scan.error.immich",
  "Immich API key required": "scan.error.api_key",
};

// Text for a scan that could not be started and, when a model is missing,
// where to add one.
export function scanErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return t("scan.error.unreachable");
  const text = t(REASONS[err.message] ?? "scan.error.other");
  return err.message === "no model installed"
    ? `${text} ${t("scan.error.add_model")}`
    : text;
}
