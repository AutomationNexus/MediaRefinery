import { ApiError } from "../api/client";
import { t } from "./i18n";

// Text for a scan that could not be started: the server's own reason and,
// when a model is missing, where to add one.
export function scanErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return t("scan.error.unreachable");
  if (err.status === 409 && /model/i.test(err.message)) {
    return `${err.message.replace(/\.?$/, ".")} ${t("scan.error.add_model")}`;
  }
  return err.message;
}
