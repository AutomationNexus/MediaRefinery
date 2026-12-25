import { Dialog } from "@headlessui/react";
import { t } from "../../lib/i18n";

interface Props {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  busyLabel?: string;
  tone?: "warning" | "danger";
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  busyLabel,
  tone = "warning",
  busy,
  error,
  onConfirm,
  onCancel,
}: Props) {
  return (
    <Dialog
      open={open}
      onClose={() => (busy ? null : onCancel())}
      className="relative z-50"
    >
      <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="w-full max-w-md rounded-lg bg-white p-6 shadow-lg dark:bg-slate-800">
          <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            {body}
          </Dialog.Description>
          {error !== null && (
            <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="mt-4 flex justify-end space-x-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50 disabled:opacity-60 dark:border-slate-600 dark:hover:bg-slate-700"
            >
              {t("dialog.cancel")}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className={
                "rounded px-3 py-1 text-sm text-white disabled:opacity-60 " +
                (tone === "danger"
                  ? "bg-red-600 hover:bg-red-700"
                  : "bg-amber-700 hover:bg-amber-800")
              }
            >
              {busy ? (busyLabel ?? confirmLabel) : confirmLabel}
            </button>
          </div>
        </Dialog.Panel>
      </div>
    </Dialog>
  );
}
