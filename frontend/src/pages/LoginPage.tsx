import { FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, login } from "../api/client";
import { t } from "../lib/i18n";

type Status =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error"; message: string }
  | { kind: "success" };

interface Props {
  notice?: string;
  onLoggedIn?: () => void | Promise<boolean | void>;
}

export default function LoginPage({ notice, onLoggedIn }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const submitting = status.kind === "submitting";

  // The page replaced the one the user was on, so take the focus to the reason.
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice !== undefined) noticeRef.current?.focus();
  }, [notice]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus({ kind: "submitting" });
    try {
      await login({ email: email.trim(), password });
      // Wipe the password from component state immediately on success
      // so it does not linger in React's fiber tree any longer than
      // strictly necessary.
      setPassword("");
      setStatus({ kind: "success" });
      if ((await onLoggedIn?.()) === false) {
        setStatus({ kind: "error", message: t("login.error.not_kept") });
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? t(`login.error.${err.code}`)
          : t("login.error.generic");
      setStatus({ kind: "error", message });
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-sm space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800"
        aria-labelledby="login-title"
      >
        <h1 id="login-title" className="text-xl font-semibold">
          {t("login.title")}
        </h1>

        {notice !== undefined && status.kind === "idle" && (
          <p ref={noticeRef} tabIndex={-1} role="status" className="text-sm text-amber-800 dark:text-amber-200">
            {notice}
          </p>
        )}

        <label className="block text-sm">
          <span className="mb-1 block">{t("login.email")}</span>
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
          />
        </label>

        <label className="block text-sm">
          <span className="mb-1 block">{t("login.password")}</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
          />
        </label>

        {status.kind === "error" && (
          <div role="alert" className="text-sm text-red-700 dark:text-red-400">
            {status.message}
          </div>
        )}

        {status.kind === "success" && (
          <div role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
            {t("login.success")}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded bg-slate-900 px-3 py-2 text-white hover:bg-slate-700 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {submitting ? t("login.submitting") : t("login.submit")}
        </button>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t("login.forgot")}
        </p>
      </form>
    </main>
  );
}
