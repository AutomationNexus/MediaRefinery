import { FormEvent, useEffect, useRef, useState } from "react";
import {
  AssetRow,
  EventDetailResponse,
  EventGroup,
  getEventGroup,
  listEventGroups,
  mergeEventGroups,
  removeAssetFromEvent,
  renameEventGroup,
  resetEventGroup,
  splitEventGroup,
} from "../../api/client";
import { t } from "../../lib/i18n";
import ConfirmDialog from "./ConfirmDialog";

type PendingChange =
  | { kind: "merge"; sourceId: string }
  | { kind: "remove"; assetId: string }
  | { kind: "reset" };

export default function EventsTab() {
  const [events, setEvents] = useState<EventGroup[]>([]);
  const [detail, setDetail] = useState<EventDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [mergeSourceId, setMergeSourceId] = useState("");
  const [splitTitle, setSplitTitle] = useState("");
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<PendingChange | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const latestOpen = useRef(0);

  async function loadEvents(openEventId?: string | null) {
    setError(null);
    const rows = await listEventGroups();
    setEvents(rows);
    if (openEventId) {
      await openEvent(openEventId, rows);
    }
  }

  async function openEvent(eventId: string, knownEvents = events) {
    // With fast switching an older answer can arrive last; only the newest counts.
    const request = ++latestOpen.current;
    setError(null);
    setDetailLoading(true);
    try {
      const response = await getEventGroup(eventId);
      if (request !== latestOpen.current) return;
      setDetail(response);
      setRenameTitle(response.event.title);
      setMergeSourceId(knownEvents.find((event) => event.event_id !== eventId)?.event_id ?? "");
      setSelectedAssetIds(new Set());
    } catch (err) {
      if (request !== latestOpen.current) return;
      setDetail(null);
      setError((err as Error).message);
    } finally {
      if (request === latestOpen.current) setDetailLoading(false);
    }
  }

  useEffect(() => {
    (async () => {
      try {
        await loadEvents(null);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Runs one change, then reloads. A failed change is shown in the open
  // dialog (or on the page); a failed reload is shown on the page.
  async function runChange(
    change: () => Promise<string | null>,
    savedMessage: string,
    onError: (message: string) => void = setError,
  ) {
    setBusy(true);
    setMessage(null);
    setError(null);
    setConfirmError(null);
    try {
      let openEventId: string | null;
      try {
        openEventId = await change();
      } catch (err) {
        onError((err as Error).message);
        return;
      }
      setConfirm(null);
      if (openEventId === null) setDetail(null);
      try {
        await loadEvents(openEventId);
      } catch (err) {
        setError((err as Error).message);
      }
      setMessage(savedMessage);
    } finally {
      setBusy(false);
    }
  }

  async function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (detail === null || busy) return;
    await runChange(
      async () =>
        (await renameEventGroup(detail.event.event_id, renameTitle)).event_id,
      t("events.rename.saved"),
    );
  }

  async function handleSplit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (detail === null || busy || selectedAssetIds.size === 0) return;
    await runChange(async () => {
      const created = await splitEventGroup(
        detail.event.event_id,
        splitTitle,
        Array.from(selectedAssetIds),
      );
      setSplitTitle("");
      return created.event_id;
    }, t("events.split.saved"));
  }

  function askConfirm(next: PendingChange) {
    setConfirmError(null);
    setConfirm(next);
  }

  async function handleConfirm() {
    if (detail === null || confirm === null) return;
    const eventId = detail.event.event_id;
    if (confirm.kind === "merge") {
      await runChange(
        async () =>
          (await mergeEventGroups(eventId, [confirm.sourceId])).event_id,
        t("events.merge.saved"),
        setConfirmError,
      );
    } else if (confirm.kind === "remove") {
      await runChange(
        async () => {
          await removeAssetFromEvent(eventId, confirm.assetId);
          return eventId;
        },
        t("events.remove.saved"),
        setConfirmError,
      );
    } else {
      await runChange(
        async () => {
          await resetEventGroup(eventId);
          return null;
        },
        t("events.reset.saved"),
        setConfirmError,
      );
    }
  }

  function confirmTexts(): { title: string; body: string; action: string } {
    if (confirm === null || detail === null) return { title: "", body: "", action: "" };
    const title = detail.event.title;
    if (confirm.kind === "merge") {
      const source = events.find((event) => event.event_id === confirm.sourceId);
      return {
        title: t("events.merge.confirm.title"),
        body: t("events.merge.confirm.body", {
          source: source?.title ?? confirm.sourceId,
          target: title,
        }),
        action: t("events.merge.action"),
      };
    }
    if (confirm.kind === "remove") {
      return {
        title: t("events.remove.confirm.title"),
        body: t("events.remove.confirm.body", { asset_id: confirm.assetId, title }),
        action: t("events.remove.action"),
      };
    }
    return {
      title: t("events.reset.confirm.title"),
      body: t("events.reset.confirm.body", { title }),
      action: t("events.reset.action"),
    };
  }

  function toggleAsset(assetId: string) {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  }

  const selectedEventId = detail?.event.event_id ?? null;
  const texts = confirmTexts();
  const mergeOptions = events.filter((event) => event.event_id !== selectedEventId);

  return (
    <section aria-labelledby="events-title" className="space-y-4">
      <div>
        <h2 id="events-title" className="text-lg font-semibold">
          {t("events.title")}
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {t("events.body")}
        </p>
      </div>

      {error !== null && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      {message !== null && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          {message}
        </p>
      )}

      {loading ? (
        <p role="status">{t("events.loading")}</p>
      ) : events.length === 0 ? (
        <p>{t("events.empty")}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,260px)_1fr]">
          <EventList
            events={events}
            selectedEventId={selectedEventId}
            disabled={busy}
            onOpen={(eventId) => {
              setMessage(null);
              void openEvent(eventId);
            }}
          />
          <div className="min-w-0">
            {detailLoading ? (
              <p role="status">{t("events.detail.loading")}</p>
            ) : detail === null ? (
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t("events.detail.empty")}
              </p>
            ) : (
              <div className="space-y-5">
                <header className="space-y-1 border-b border-slate-200 pb-3 dark:border-slate-700">
                  <h3 className="text-base font-semibold">{detail.event.title}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t("events.detail.count", { n: detail.event.asset_count })}
                    {sourceSummary(detail.event)}
                  </p>
                </header>

                <form onSubmit={handleRename} className="flex flex-wrap gap-2 text-sm">
                  <label className="min-w-0 flex-1">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      {t("events.rename.label")}
                    </span>
                    <input
                      value={renameTitle}
                      onChange={(event) => setRenameTitle(event.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-700"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={busy}
                    className="self-end rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700"
                  >
                    {t("events.rename.action")}
                  </button>
                </form>

                <div className="flex flex-wrap gap-2 text-sm">
                  <label className="min-w-0 flex-1">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      {t("events.merge.label")}
                    </span>
                    <select
                      value={mergeSourceId}
                      onChange={(event) => setMergeSourceId(event.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-700"
                    >
                      <option value="">{t("events.merge.none")}</option>
                      {mergeOptions.map((event) => (
                        <option key={event.event_id} value={event.event_id}>
                          {event.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={busy || !mergeSourceId}
                    onClick={() =>
                      askConfirm({ kind: "merge", sourceId: mergeSourceId })
                    }
                    className="self-end rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700"
                  >
                    {t("events.merge.action")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => askConfirm({ kind: "reset" })}
                    className="self-end rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700"
                  >
                    {t("events.reset.action")}
                  </button>
                </div>

                <form onSubmit={handleSplit} className="space-y-2 text-sm">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                      {t("events.split.label")}
                    </span>
                    <input
                      value={splitTitle}
                      onChange={(event) => setSplitTitle(event.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-700"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={busy || !splitTitle.trim() || selectedAssetIds.size === 0}
                    className="rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700"
                  >
                    {t("events.split.action", { n: selectedAssetIds.size })}
                  </button>
                </form>

                <EventAssets
                  assets={detail.assets}
                  selectedAssetIds={selectedAssetIds}
                  onToggle={toggleAsset}
                  disabled={busy}
                  onRemove={(assetId) => askConfirm({ kind: "remove", assetId })}
                />
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={texts.title}
        body={texts.body}
        confirmLabel={texts.action}
        busy={busy}
        error={confirmError}
        onConfirm={() => void handleConfirm()}
        onCancel={() => setConfirm(null)}
      />
    </section>
  );
}

function EventList({
  events,
  selectedEventId,
  disabled,
  onOpen,
}: {
  events: EventGroup[];
  selectedEventId: string | null;
  disabled: boolean;
  onOpen: (eventId: string) => void;
}) {
  return (
    <div className="space-y-2">
      {events.map((event) => {
        const selected = event.event_id === selectedEventId;
        return (
          <button
            key={event.event_id}
            type="button"
            disabled={disabled}
            onClick={() => onOpen(event.event_id)}
            className={
              "block w-full rounded border px-3 py-2 text-left text-sm " +
              (selected
                ? "border-blue-600 bg-blue-50 dark:bg-blue-950/30"
                : "border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-700")
            }
          >
            <span className="block truncate font-medium">{event.title}</span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {t("events.list.count", { n: event.asset_count })}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function EventAssets({
  assets,
  selectedAssetIds,
  disabled,
  onToggle,
  onRemove,
}: {
  assets: AssetRow[];
  selectedAssetIds: Set<string>;
  disabled: boolean;
  onToggle: (assetId: string) => void;
  onRemove: (assetId: string) => void;
}) {
  if (assets.length === 0) return <p>{t("events.assets.empty")}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 dark:border-slate-700">
            <th scope="col" className="py-2 pr-3">
              {t("events.assets.select")}
            </th>
            <th scope="col" className="py-2 pr-3">
              {t("events.assets.asset")}
            </th>
            <th scope="col" className="py-2 pr-3">
              {t("events.assets.kind")}
            </th>
            <th scope="col" className="py-2 pr-3">
              {t("events.assets.action")}
            </th>
          </tr>
        </thead>
        <tbody>
          {assets.map((asset) => (
            <tr key={asset.asset_id} className="border-b border-slate-100 dark:border-slate-800">
              <td className="py-2 pr-3">
                <input
                  type="checkbox"
                  checked={selectedAssetIds.has(asset.asset_id)}
                  onChange={() => onToggle(asset.asset_id)}
                  aria-label={t("events.assets.select_asset", {
                    asset_id: asset.asset_id,
                  })}
                />
              </td>
              <td className="py-2 pr-3 font-mono text-xs">{asset.asset_id}</td>
              <td className="py-2 pr-3">{asset.analysis?.media_kind ?? asset.media_type}</td>
              <td className="py-2 pr-3">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onRemove(asset.asset_id)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-700"
                >
                  {t("events.remove.action")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function sourceSummary(event: EventGroup): string {
  const day = typeof event.source.day === "string" ? event.source.day : null;
  const place = typeof event.source.place === "string" ? event.source.place : null;
  const parts = [day, place].filter(Boolean);
  return parts.length ? ` - ${parts.join(" - ")}` : "";
}
