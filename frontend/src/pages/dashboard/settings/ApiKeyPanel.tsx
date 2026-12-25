import { FormEvent, useEffect, useState } from "react";
import {
  ApiError,
  ApiKeyStatus,
  getApiKeyStatus,
  storeApiKey,
} from "../../../api/client";
import { apiKeyErrorMessage } from "../../../lib/apiKeyError";
import { t } from "../../../lib/i18n";

export default function ApiKeyPanel() {
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function load() {
    setLoadError(null);
    try {
      setKeyStatus(await getApiKeyStatus());
    } catch {
      setLoadError(t("settings.api_key.error.load"));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await storeApiKey(apiKey.trim(), "primary", true);
      setApiKey("");
      setSaved(true);
      await load();
    } catch (err) {
      const fallback =
        err instanceof ApiError && err.status === 400
          ? t("wizard.api_key.error")
          : t("settings.api_key.error.save");
      setError(apiKeyErrorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  // The server uses the key that was stored last.
  const current = keyStatus?.api_keys[keyStatus.api_keys.length - 1];

  return (
    <section aria-labelledby="api-key-title" className="space-y-3">
      <h3 id="api-key-title" className="text-base font-semibold">
        {t("settings.api_key.title")}
      </h3>
      {loadError !== null && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {loadError}
        </p>
      )}
      {keyStatus !== null && !keyStatus.required_for_scans ? (
        <p className="text-sm">{t("settings.api_key.not_needed")}</p>
      ) : (
        <>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t("settings.api_key.body")}
          </p>
          {keyStatus !== null && (
            <p className="text-sm">
              {current === undefined
                ? t("settings.api_key.none")
                : t("settings.api_key.current", { created_at: current.created_at })}
            </p>
          )}
          <form onSubmit={onSubmit} className="space-y-3">
            <label className="block text-sm">
              <span className="mb-1 block">{t("settings.api_key.label")}</span>
              <input
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                disabled={busy}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-600 dark:bg-slate-900"
              />
            </label>
            {error !== null && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {error}
              </p>
            )}
            {saved && (
              <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
                {t("settings.api_key.saved")}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || apiKey.trim().length === 0}
              className="rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {busy ? t("wizard.api_key.saving") : t("wizard.api_key.action")}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
