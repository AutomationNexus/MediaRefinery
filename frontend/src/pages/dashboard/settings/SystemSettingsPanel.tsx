import { useEffect, useState } from "react";
import {
  ApiError,
  SystemConfig,
  getSystemConfig,
  patchSystemConfig,
} from "../../../api/client";
import { t } from "../../../lib/i18n";

type MediaSampling = NonNullable<SystemConfig["media_sampling"]>;
type Ocr = NonNullable<SystemConfig["ocr"]>;

const defaultSampling = (): MediaSampling => ({
  enabled: false,
  max_original_bytes: 262144000,
  max_duration_seconds: 300,
  max_frames: 3,
  extraction_timeout_seconds: 60,
  ffmpeg_path: "ffmpeg",
});

const defaultOcr = (): Ocr => ({
  enabled: true,
  max_inputs: 4,
  max_text_chars: 20000,
});

const FIELD_LABELS: Record<string, string> = {
  immich_base_url: "settings.system.immich_url",
  base_url: "settings.system.base_url",
  trusted_proxies: "settings.system.trusted_proxies",
  auto_scan_enabled: "settings.system.auto_scan",
  session_ttl_seconds: "settings.system.session_ttl",
  revalidate_interval_seconds: "settings.system.revalidate",
  login_rate_per_min: "settings.system.login_rate",
  "media_sampling.enabled": "settings.system.sampling.enabled",
  "media_sampling.max_frames": "settings.system.sampling.max_frames",
  "ocr.enabled": "settings.system.ocr.enabled",
  "ocr.max_inputs": "settings.system.ocr.max_inputs",
};

// The server names the setting by its key; show the label of the field.
function failedText(key: string, err: unknown): string {
  const field = t(FIELD_LABELS[key] ?? key);
  if (!(err instanceof ApiError && err.status === 422)) {
    return t("settings.system.error.field", { field });
  }
  const reason = err.message.startsWith(`${key} `)
    ? `${field} ${err.message.slice(key.length + 1)}`
    : `${field}: ${err.message}`;
  return `${reason}.`;
}

// 502 and above (also 520 to 524) come from a proxy, not from the server, so
// the change may still be stored.
function answerLost(err: unknown): boolean {
  return !(err instanceof ApiError) || err.status >= 502;
}

export default function SystemSettingsPanel() {
  const [form, setForm] = useState<SystemConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedText, setSavedText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invalidKey, setInvalidKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function loadForm() {
    const cfg = await getSystemConfig();
    setForm({
      ...cfg,
      media_sampling: { ...defaultSampling(), ...cfg.media_sampling },
      ocr: { ...defaultOcr(), ...cfg.ocr },
    });
  }

  useEffect(() => {
    (async () => {
      try {
        await loadForm();
      } catch (err) {
        setLoadError(
          err instanceof ApiError && err.status === 403
            ? t("settings.system.admin_only")
            : t("settings.system.error.load"),
        );
      }
    })();
  }, []);

  function update<K extends keyof SystemConfig>(key: K, value: SystemConfig[K]) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function updateSampling<K extends keyof MediaSampling>(
    key: K,
    value: MediaSampling[K],
  ) {
    setForm((prev) =>
      prev
        ? {
            ...prev,
            media_sampling: {
              ...defaultSampling(),
              ...prev.media_sampling,
              [key]: value,
            },
          }
        : prev,
    );
  }

  function updateOcr<K extends keyof Ocr>(key: K, value: Ocr[K]) {
    setForm((prev) =>
      prev
        ? {
            ...prev,
            ocr: { ...defaultOcr(), ...prev.ocr, [key]: value },
          }
        : prev,
    );
  }

  async function onSave() {
    if (!form) return;
    setSaving(true);
    setError(null);
    setInvalidKey(null);
    setSavedText(null);
    let key = "";
    let stored = 0;
    let restart = false;
    try {
      const patches: Array<[string, unknown]> = [
        ["immich_base_url", form.immich_base_url],
        ["base_url", form.base_url],
        ["trusted_proxies", form.trusted_proxies ?? ""],
        ["auto_scan_enabled", form.auto_scan_enabled ?? true],
        ["session_ttl_seconds", form.session_ttl_seconds ?? 43200],
        ["revalidate_interval_seconds", form.revalidate_interval_seconds ?? 300],
        ["login_rate_per_min", form.login_rate_per_min ?? 5],
        ["media_sampling.enabled", form.media_sampling?.enabled ?? false],
        [
          "media_sampling.max_frames",
          form.media_sampling?.max_frames ?? 3,
        ],
        ["ocr.enabled", form.ocr?.enabled ?? true],
        ["ocr.max_inputs", form.ocr?.max_inputs ?? 4],
      ];
      for (const [name, value] of patches) {
        key = name;
        const saved = await patchSystemConfig(name, value);
        restart ||= saved.restartRequired;
        stored += 1;
      }
      setSavedText(t(restart ? "settings.system.saved_restart" : "settings.saved"));
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) setInvalidKey(key);
      const lost = answerLost(err);
      const parts = [
        lost
          ? t("settings.system.error.unknown", { field: t(FIELD_LABELS[key] ?? key) })
          : failedText(key, err),
      ];
      if (stored > 0) parts.push(t("settings.system.error.stored"));
      else if (!lost) parts.push(t("settings.system.error.none_stored"));
      if (restart) parts.push(t("settings.system.error.restart"));
      if (lost) {
        try {
          await loadForm();
          parts.push(t("settings.system.error.reloaded"));
        } catch {
          parts.push(t("settings.system.error.not_reloaded"));
        }
      }
      setError(parts.join(" "));
    } finally {
      setSaving(false);
    }
  }

  const invalid = (key: string) =>
    key === invalidKey
      ? { "aria-invalid": true, "aria-describedby": "system-settings-error" }
      : {};

  if (loadError !== null) {
    return (
      <section className="space-y-2">
        <h3 className="font-semibold">{t("settings.system.title")}</h3>
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {loadError}
        </p>
      </section>
    );
  }
  if (form === null) {
    return null;
  }

  return (
    <section className="space-y-4">
      <h3 className="font-semibold">{t("settings.system.title")}</h3>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        {t("settings.system.body")}
      </p>

      <label className="block space-y-1 text-sm">
        <span>{t("settings.system.immich_url")}</span>
        <input
          type="url"
          className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
          {...invalid("immich_base_url")}
          value={form.immich_base_url ?? ""}
          onChange={(e) => update("immich_base_url", e.target.value)}
        />
      </label>

      <label className="block space-y-1 text-sm">
        <span>{t("settings.system.base_url")}</span>
        <input
          type="url"
          className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
          {...invalid("base_url")}
          value={form.base_url ?? ""}
          onChange={(e) => update("base_url", e.target.value)}
        />
      </label>

      <label className="block space-y-1 text-sm">
        <span>{t("settings.system.trusted_proxies")}</span>
        <input
          type="text"
          className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
          {...invalid("trusted_proxies")}
          value={form.trusted_proxies ?? ""}
          onChange={(e) => update("trusted_proxies", e.target.value)}
        />
      </label>

      <p className="text-sm">
        {t(form.demo_mode ? "settings.system.demo_mode.on" : "settings.system.demo_mode.off")}
      </p>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          {...invalid("auto_scan_enabled")}
          checked={form.auto_scan_enabled ?? true}
          onChange={(e) => update("auto_scan_enabled", e.target.checked)}
        />
        <span>{t("settings.system.auto_scan")}</span>
      </label>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block space-y-1 text-sm">
          <span>{t("settings.system.session_ttl")}</span>
          <input
            type="number"
            min={60}
            className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
            {...invalid("session_ttl_seconds")}
            value={form.session_ttl_seconds ?? 43200}
            onChange={(e) =>
              update("session_ttl_seconds", Number(e.target.value))
            }
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("settings.system.revalidate")}</span>
          <input
            type="number"
            min={30}
            className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
            {...invalid("revalidate_interval_seconds")}
            value={form.revalidate_interval_seconds ?? 300}
            onChange={(e) =>
              update("revalidate_interval_seconds", Number(e.target.value))
            }
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("settings.system.login_rate")}</span>
          <input
            type="number"
            min={1}
            className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
            {...invalid("login_rate_per_min")}
            value={form.login_rate_per_min ?? 5}
            onChange={(e) =>
              update("login_rate_per_min", Number(e.target.value))
            }
          />
        </label>
      </div>

      <fieldset className="space-y-2 rounded border border-slate-200 p-3 dark:border-slate-600">
        <legend className="px-1 text-sm font-medium">
          {t("settings.system.sampling.title")}
        </legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            {...invalid("media_sampling.enabled")}
            checked={form.media_sampling?.enabled ?? false}
            onChange={(e) => updateSampling("enabled", e.target.checked)}
          />
          <span>{t("settings.system.sampling.enabled")}</span>
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("settings.system.sampling.max_frames")}</span>
          <input
            type="number"
            min={1}
            max={10}
            className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
            {...invalid("media_sampling.max_frames")}
            value={form.media_sampling?.max_frames ?? 3}
            onChange={(e) =>
              updateSampling("max_frames", Number(e.target.value))
            }
          />
        </label>
      </fieldset>

      <fieldset className="space-y-2 rounded border border-slate-200 p-3 dark:border-slate-600">
        <legend className="px-1 text-sm font-medium">
          {t("settings.system.ocr.title")}
        </legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            {...invalid("ocr.enabled")}
            checked={form.ocr?.enabled ?? true}
            onChange={(e) => updateOcr("enabled", e.target.checked)}
          />
          <span>{t("settings.system.ocr.enabled")}</span>
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("settings.system.ocr.max_inputs")}</span>
          <input
            type="number"
            min={1}
            className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
            {...invalid("ocr.max_inputs")}
            value={form.ocr?.max_inputs ?? 4}
            onChange={(e) => updateOcr("max_inputs", Number(e.target.value))}
          />
        </label>
      </fieldset>

      {error !== null && (
        <p id="system-settings-error" role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      {savedText !== null && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          {savedText}
        </p>
      )}

      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        className="rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700 disabled:opacity-60"
      >
        {saving ? t("settings.saving") : t("settings.system.save")}
      </button>
    </section>
  );
}
