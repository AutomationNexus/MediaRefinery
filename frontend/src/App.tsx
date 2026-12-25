import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  ApiKeyStatus,
  BootstrapStatus,
  InstalledModel,
  MeResponse,
  getBootstrap,
  getApiKeyStatus,
  getInstalledModels,
  getMe,
  logout,
  onSessionExpired,
} from "./api/client";
import LoginPage from "./pages/LoginPage";
import Wizard from "./pages/Wizard";
import DashboardPage from "./pages/dashboard/DashboardPage";
import { t } from "./lib/i18n";

// Routing shell — purely a function of server-derived facts:
//   - bootstrap.terms_accepted: the project terms are recorded
//   - me:                       authed user, or null
//   - models, API key:          what a scan needs
//
// Order:
//   terms not accepted          → Wizard(phase="setup")
//   not authed                  → LoginPage
//   authed, model or key missing → Wizard(phase="install")
//   authed, all present         → DashboardPage
//
// The first sign-in creates the admin user, so the sign-in must not wait
// for bootstrap.ready (which needs an admin).
//
// We never persist this state — every reload re-fetches.

const NO_API_KEYS: ApiKeyStatus = { api_keys: [], required_for_scans: true };

type Snapshot = {
  bootstrap: BootstrapStatus;
  me: MeResponse | null;
  models: InstalledModel[];
  apiKeyStatus: ApiKeyStatus;
};

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);

  // Resolves to false when the server does not see a session.
  const refresh = useCallback(async () => {
    setError(null);
    let bootstrap: BootstrapStatus | null = null;
    try {
      bootstrap = await getBootstrap();
      let me: MeResponse | null = null;
      let models: InstalledModel[] = [];
      let apiKeyStatus = NO_API_KEYS;
      if (bootstrap.terms_accepted) {
        me = await getMe();
        if (me !== null) {
          models = await getInstalledModels();
          apiKeyStatus = await getApiKeyStatus();
        }
      }
      setSnapshot({ bootstrap, me, models, apiKeyStatus });
      setSessionEnded(false);
      return !bootstrap.terms_accepted || me !== null;
    } catch (err) {
      if (bootstrap !== null && err instanceof ApiError && err.status === 401) {
        // The session ended while the rest was loading.
        setSnapshot({ bootstrap, me: null, models: [], apiKeyStatus: NO_API_KEYS });
        return false;
      }
      setError((err as Error).message);
    }
  }, []);

  useEffect(
    () =>
      onSessionExpired(() => {
        setSessionEnded(true);
        setSnapshot(
          (prev) =>
            prev && { ...prev, me: null, models: [], apiKeyStatus: NO_API_KEYS },
        );
      }),
    [],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (error !== null) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
        <button
          type="button"
          onClick={refresh}
          className="rounded border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700"
        >
          {t("app.retry")}
        </button>
      </main>
    );
  }

  if (snapshot === null) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4">
        <p role="status" aria-live="polite" className="text-sm">
          …
        </p>
      </main>
    );
  }

  if (!snapshot.bootstrap.terms_accepted) {
    return <Wizard key="setup" phase="setup" onSetupRecorded={refresh} />;
  }
  if (snapshot.me === null) {
    return (
      <LoginPage
        notice={sessionEnded ? t("login.session_ended") : undefined}
        onLoggedIn={refresh}
      />
    );
  }
  // Without real scans (demo mode) the active model has no file on disk.
  const realScans = snapshot.apiKeyStatus.required_for_scans;
  const modelReady = snapshot.models.some(
    (m) => m.active && (m.present_on_disk || !realScans),
  );
  const apiKeysReady = !realScans || snapshot.apiKeyStatus.api_keys.length > 0;
  // Only an admin may install a model; the wizard would refuse every step.
  if (!modelReady && !snapshot.me.is_admin) {
    const signOut = async () => {
      setLogoutFailed(false);
      try {
        await logout();
      } catch {
        setLogoutFailed(true);
        return;
      }
      await refresh();
    };
    const button =
      "rounded border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700";
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
        <p className="text-sm">{t("app.no_model")}</p>
        {logoutFailed && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {t("app.logout_failed")}
          </p>
        )}
        <div className="flex gap-2">
          <button type="button" onClick={refresh} className={button}>
            {t("app.retry")}
          </button>
          <button type="button" onClick={signOut} className={button}>
            {t("dashboard.logout")}
          </button>
        </div>
      </main>
    );
  }
  if (!modelReady || !apiKeysReady) {
    return (
      <Wizard
        key="install"
        phase="install"
        hasModel={modelReady}
        hasApiKey={apiKeysReady}
        onInstallDone={refresh}
      />
    );
  }
  return <DashboardPage me={snapshot.me} onLoggedOut={refresh} />;
}
