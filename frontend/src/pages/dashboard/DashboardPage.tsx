import { KeyboardEvent, useEffect, useState } from "react";
import {
  MeResponse,
  getCategories,
  logout,
  startScan,
} from "../../api/client";
import { t } from "../../lib/i18n";
import { scanErrorMessage } from "../../lib/scanError";
import AuditTable from "./AuditTable";
import CategoriesEditor from "./CategoriesEditor";
import PoliciesEditor from "./PoliciesEditor";
import RunDetail from "./RunDetail";
import RunsList from "./RunsList";
import AssetsList from "./assets/AssetsList";
import EventsTab from "./EventsTab";
import ModelsTab from "./ModelsTab";
import ApiKeyPanel from "./settings/ApiKeyPanel";
import AutoScanPanel from "./settings/AutoScanPanel";
import DangerZone from "./settings/DangerZone";
import SystemSettingsPanel from "./settings/SystemSettingsPanel";
import UnlockPanel from "./settings/UnlockPanel";

type Tab = "runs" | "audit" | "assets" | "events" | "models" | "settings";

const ALL_TABS: Tab[] = [
  "runs",
  "audit",
  "assets",
  "events",
  "models",
  "settings",
];

interface Props {
  me: MeResponse;
  onLoggedOut: () => void;
}

export default function DashboardPage({ me, onLoggedOut }: Props) {
  const [tab, setTab] = useState<Tab>("runs");
  const [openRunId, setOpenRunId] = useState<number | null>(null);
  const [needsReclassify, setNeedsReclassify] = useState(false);
  const [rescanBusy, setRescanBusy] = useState(false);
  const [rescanMessage, setRescanMessage] = useState<string | null>(null);
  const [rescanError, setRescanError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);

  const tabs = ALL_TABS.filter((id) => id !== "models" || me.is_admin);

  useEffect(() => {
    (async () => {
      try {
        const r = await getCategories();
        setNeedsReclassify(r.needs_reclassify);
      } catch {
        // surfaced lazily by the settings panel; don't gate the dashboard
      }
    })();
  }, []);

  async function triggerRescan() {
    setRescanError(null);
    setRescanMessage(null);
    setRescanBusy(true);
    try {
      const resp = await startScan();
      setRescanMessage(t("dashboard.reclassify.started", { run_id: resp.run_id }));
      setNeedsReclassify(false);
    } catch (err) {
      setRescanError(scanErrorMessage(err));
    } finally {
      setRescanBusy(false);
    }
  }

  function selectTab(id: Tab) {
    setTab(id);
    setOpenRunId(null);
  }

  function handleTabKey(event: KeyboardEvent<HTMLElement>) {
    const index = tabs.indexOf(tab);
    let next: Tab;
    if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
    else if (event.key === "ArrowLeft")
      next = tabs[(index - 1 + tabs.length) % tabs.length];
    else if (event.key === "Home") next = tabs[0];
    else if (event.key === "End") next = tabs[tabs.length - 1];
    else return;
    event.preventDefault();
    selectTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  }

  async function handleLogout() {
    setLoggingOut(true);
    setLogoutFailed(false);
    try {
      await logout();
    } catch {
      setLogoutFailed(true);
      return;
    } finally {
      setLoggingOut(false);
    }
    onLoggedOut();
  }

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-800">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <h1 className="text-lg font-semibold">{t("dashboard.title")}</h1>
          <div className="flex items-center space-x-3 text-sm">
            <span>
              {t("dashboard.signed_in_as", {
                who: me.name ?? me.email,
              })}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-600 dark:hover:bg-slate-700"
            >
              {t("dashboard.logout")}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-4 py-6 space-y-6">
        {logoutFailed && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {t("app.logout_failed")}
          </p>
        )}
        {needsReclassify && (
          <section
            role="status"
            aria-live="polite"
            className="rounded border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-900/20"
          >
            <h2 className="font-semibold">{t("dashboard.reclassify.title")}</h2>
            <p className="mt-1">{t("dashboard.reclassify.body")}</p>
            {rescanError !== null && (
              <p role="alert" className="mt-2 text-red-700 dark:text-red-400">
                {rescanError}
              </p>
            )}
            <button
              type="button"
              onClick={triggerRescan}
              disabled={rescanBusy}
              className="mt-3 rounded bg-amber-700 px-3 py-1 text-white hover:bg-amber-800 disabled:opacity-60"
            >
              {rescanBusy
                ? t("dashboard.reclassify.starting")
                : t("dashboard.reclassify.action")}
            </button>
          </section>
        )}
        {rescanMessage !== null && !needsReclassify && (
          <p role="status" aria-live="polite" className="text-sm text-emerald-700 dark:text-emerald-400">
            {rescanMessage}
          </p>
        )}

        <nav role="tablist" aria-label={t("dashboard.title")} onKeyDown={handleTabKey} className="flex space-x-2 border-b border-slate-200 dark:border-slate-700">
          {tabs.map((id) => {
            const labelKey = `dashboard.tab.${id}` as const;
            const selected = tab === id;
            return (
              <button
                key={id}
                role="tab"
                aria-selected={selected}
                aria-controls={`panel-${id}`}
                id={`tab-${id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTab(id)}
                className={
                  "px-3 py-2 text-sm " +
                  (selected
                    ? "border-b-2 border-blue-600 font-semibold"
                    : "text-slate-600 dark:text-slate-300")
                }
              >
                {t(labelKey)}
              </button>
            );
          })}
        </nav>

        <div
          id={`panel-${tab}`}
          role="tabpanel"
          aria-labelledby={`tab-${tab}`}
          className="rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800"
        >
          {tab === "runs" && openRunId === null && (
            <RunsList onOpenRun={setOpenRunId} />
          )}
          {tab === "runs" && openRunId !== null && (
            <RunDetail runId={openRunId} onBack={() => setOpenRunId(null)} />
          )}
          {tab === "audit" && <AuditTable />}
          {tab === "assets" && <AssetsList />}
          {tab === "events" && <EventsTab />}
          {tab === "models" && me.is_admin && <ModelsTab />}
          {tab === "settings" && (
            <div className="space-y-6">
              <h2 id="settings-title" className="text-lg font-semibold">
                {t("settings.title")}
              </h2>
              {me.is_admin && <SystemSettingsPanel />}
              <CategoriesEditor />
              <PoliciesEditor />
              <ApiKeyPanel />
              <AutoScanPanel />
              <UnlockPanel />
              <DangerZone me={me} onLoggedOut={onLoggedOut} />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
