import { ApiError } from "../api/client";
import { t } from "./i18n";

// Text for a key that was not stored. `fallback` is used for any other reason.
export function apiKeyErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.message === "api_key_invalid:network_unreachable") {
    return t("wizard.api_key.unreachable");
  }
  return fallback;
}
