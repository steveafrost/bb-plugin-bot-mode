import { useCallback, useEffect, useState } from "react";
import { experimental_showErrorToast, useRealtime } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  Bot,
  Routine,
  RoutineRun,
} from "../../contract";
import { BOT_MODE_CHANGED_CHANNEL } from "../../lib/realtime";
import { errorText, useBotModeRpc, useBotModeSnapshot, useOrderedBots } from "../../hooks/useBotModeData";
import { IconClock, IconPause, IconPencil, IconPlay, IconPlus, IconTrash } from "../icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { ErrorAlert, LoadingBlock, PageShell } from "./page-shell";
import { ProactivityEditor, SettingsForm } from "./settings-form";

function showError(cause: unknown, fallback: string) {
  experimental_showErrorToast({ error: cause, fallbackMessage: fallback });
}

function formatWhen(ms: number | null | undefined): string {
  if (!ms) return "Never";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function botName(botId: string, bots: Bot[]): string {
  return bots.find((bot) => bot.id === botId)?.name ?? "Unknown Bot";
}

function statusLabel(routine: Routine): string {
  if (!routine.enabled) return "Paused";
  switch (routine.lastStatus) {
    case "running":
      return "Running";
    case "succeeded":
      return "Last run succeeded";
    case "failed":
      return "Last run failed";
    case "skipped":
      return "Last run skipped";
    default:
      return "Scheduled";
  }
}

function statusTone(routine: Routine): string {
  if (!routine.enabled) return "muted";
  if (routine.lastStatus === "failed" || routine.lastStatus === "skipped") return "text-destructive";
  if (routine.lastStatus === "succeeded") return "text-emerald-600";
  return "muted";
}

function RoutineEditorDialog({
  open,
  onOpenChange,
  routine,
  bot,
  bots,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  routine: Routine | null;
  bot: Bot | null;
  bots: Bot[];
  onSaved: () => void;
}) {
  const rpc = useBotModeRpc();
  const [botId, setBotId] = useState("");
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [cron, setCron] = useState("0 9 * * 1-5");
  const [timezone, setTimezone] = useState(localTimezone);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBotId(routine?.botId ?? bot?.id ?? bots.find((entry) => !entry.archived)?.id ?? "");
    setName(routine?.name ?? "");
    setInstruction(routine?.instruction ?? "");
    setCron(routine?.cron ?? "0 9 * * 1-5");
    setTimezone(routine?.timezone ?? localTimezone());
    setEnabled(routine?.enabled ?? true);
    setError(null);
  }, [open, routine, bot, bots]);

  const submit = async () => {
    const trimmedName = name.trim();
    const trimmedInstruction = instruction.trim();
    const trimmedCron = cron.trim();
    const trimmedZone = timezone.trim();
    if (!botId) {
      setError("Choose the Bot that carries out this routine.");
      return;
    }
    if (!trimmedName) {
      setError("Give the routine a name.");
      return;
    }
    if (!trimmedInstruction) {
      setError("Write what the Bot should do each time this runs.");
      return;
    }
    if (!trimmedCron) {
      setError("Give a five-field cron schedule, for example 0 9 * * 1-5.");
      return;
    }
    if (!trimmedZone) {
      setError("Give an IANA time zone, for example America/New_York.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (routine) {
        await rpc.call("routines.update", {
          routineId: routine.id,
          name: trimmedName,
          instruction: trimmedInstruction,
          cron: trimmedCron,
          timezone: trimmedZone,
          enabled,
        });
        toast.success("Routine saved");
      } else {
        await rpc.call("routines.create", {
          botId,
          name: trimmedName,
          instruction: trimmedInstruction,
          cron: trimmedCron,
          timezone: trimmedZone,
          enabled,
        });
        toast.success("Routine created");
      }
      onOpenChange(false);
      onSaved();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save the routine."));
      showError(cause, "Couldn’t save the routine.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{routine ? "Edit routine" : "New routine"}</DialogTitle>
          <DialogDescription>
            A routine is a standing instruction on a schedule. Its reply lands in the Bot’s conversation like any other message.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {routine ? null : (
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Bot</span>
              <select
                className="openbot-input"
                aria-label="Bot"
                value={botId}
                onChange={(event) => setBotId(event.target.value)}
              >
                {bots
                  .filter((entry) => !entry.archived)
                  .map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Name</span>
            <input
              className="openbot-input"
              aria-label="Name"
              maxLength={120}
              placeholder="Morning inbox check"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Instruction</span>
            <textarea
              className="openbot-input min-h-24"
              aria-label="Instruction"
              maxLength={4000}
              placeholder="Summarize unread mail from clients and say what needs a reply today."
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Schedule (cron)</span>
              <input
                className="openbot-input font-mono"
                aria-label="Schedule"
                maxLength={120}
                placeholder="0 9 * * 1-5"
                value={cron}
                onChange={(event) => setCron(event.target.value)}
              />
              <span className="text-xs muted">minute hour day-of-month month day-of-week</span>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Time zone</span>
              <input
                className="openbot-input"
                aria-label="Time zone"
                maxLength={80}
                placeholder="America/New_York"
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            <span>Enabled</span>
          </label>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <button type="button" className="openbot-button openbot-button-ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void submit()}>
            {saving ? "Saving…" : routine ? "Save routine" : "Create routine"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RoutineRuns({ routineId }: { routineId: string }) {
  const rpc = useBotModeRpc();
  const [runs, setRuns] = useState<RoutineRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = (await rpc.call("routines.runs", { routineId, limit: 5 })) as RoutineRun[];
      setRuns(result);
    } catch (cause) {
      setError(errorText(cause, "Couldn’t load routine runs."));
    }
  }, [rpc, routineId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (runs === null) return <p className="text-xs muted">Loading runs…</p>;
  if (runs.length === 0) return <p className="text-xs muted">No runs yet.</p>;
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {runs.map((run) => (
        <li key={run.id} className="flex flex-wrap items-center gap-2">
          <span className={run.status === "failed" ? "text-destructive" : "muted"}>{run.status}</span>
          <span className="muted">{formatWhen(run.startedAt)}</span>
          {run.error ? <span className="text-destructive">{run.error}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function RoutineCard({
  routine,
  bots,
  onEdit,
  onChanged,
}: {
  routine: Routine;
  bots: Bot[];
  onEdit: (routine: Routine) => void;
  onChanged: () => void;
}) {
  const rpc = useBotModeRpc();
  const [busy, setBusy] = useState(false);
  const [showRuns, setShowRuns] = useState(false);

  const call = async (action: () => Promise<unknown>, fallback: string, success?: string) => {
    setBusy(true);
    try {
      await action();
      if (success) toast.success(success);
      onChanged();
    } catch (cause) {
      showError(cause, fallback);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="openbot-card flex flex-col gap-2 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{routine.name}</p>
          <p className="text-xs muted">
            {botName(routine.botId, bots)} · <code className="font-mono">{routine.cron}</code> · {routine.timezone}
          </p>
        </div>
        <span className={`text-xs ${statusTone(routine)}`}>{statusLabel(routine)}</span>
      </div>
      <p className="text-sm muted line-clamp-2">{routine.instruction}</p>
      <p className="text-xs muted">
        Next run: {routine.enabled ? formatWhen(routine.nextRunAt) : "Paused"} · Last run: {formatWhen(routine.lastRunAt)}
      </p>
      {routine.lastError ? <p className="text-xs text-destructive">{routine.lastError}</p> : null}
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          className="openbot-button openbot-button-secondary text-xs"
          disabled={busy || !routine.enabled}
          onClick={() =>
            void call(
              () => rpc.call("routines.run", { routineId: routine.id }),
              "Couldn’t run the routine.",
              "Routine started",
            )
          }
        >
          <IconPlay className="size-3.5" /> Run now
        </button>
        <button
          type="button"
          className="openbot-button openbot-button-secondary text-xs"
          disabled={busy}
          onClick={() =>
            void call(
              () =>
                rpc.call(routine.enabled ? "routines.pause" : "routines.resume", { routineId: routine.id }),
              "Couldn’t change the routine.",
              routine.enabled ? "Routine paused" : "Routine resumed",
            )
          }
        >
          {routine.enabled ? <IconPause className="size-3.5" /> : <IconClock className="size-3.5" />}
          {routine.enabled ? "Pause" : "Resume"}
        </button>
        <button type="button" className="openbot-button openbot-button-ghost text-xs" disabled={busy} onClick={() => onEdit(routine)}>
          <IconPencil className="size-3.5" /> Edit
        </button>
        <button
          type="button"
          className="openbot-button openbot-button-ghost text-xs"
          disabled={busy}
          onClick={() => setShowRuns((value) => !value)}
        >
          {showRuns ? "Hide runs" : "Runs"}
        </button>
        <button
          type="button"
          className="openbot-button openbot-button-ghost text-xs text-destructive"
          disabled={busy}
          onClick={() =>
            void call(
              () => rpc.call("routines.delete", { routineId: routine.id }),
              "Couldn’t delete the routine.",
              "Routine deleted",
            )
          }
        >
          <IconTrash className="size-3.5" /> Delete
        </button>
      </div>
      {showRuns ? <RoutineRuns routineId={routine.id} /> : null}
    </div>
  );
}

export function BotRoutinesCard({ bot }: { bot: Bot }) {
  const snapshot = useBotModeSnapshot();
  const routines = (snapshot.data?.routines ?? []).filter((routine) => routine.botId === bot.id);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Routine | null>(null);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => void snapshot.refetch());

  return (
    <section className="openbot-card flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium">Routines</h2>
          <p className="text-sm muted">Standing instructions {bot.name} carries out on a schedule.</p>
        </div>
        <button
          type="button"
          className="openbot-button openbot-button-secondary text-xs"
          onClick={() => {
            setEditing(null);
            setEditorOpen(true);
          }}
        >
          <IconPlus className="size-3.5" /> New routine
        </button>
      </div>
      {routines.length === 0 ? (
        <p className="text-sm muted">No routines yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {routines.map((routine) => (
            <li key={routine.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-medium">{routine.name}</span>
                <span className="block text-xs muted">
                  {routine.enabled ? formatWhen(routine.nextRunAt) : "Paused"} · <code className="font-mono">{routine.cron}</code>
                </span>
              </span>
              <button
                type="button"
                className="openbot-button openbot-button-ghost text-xs"
                onClick={() => {
                  setEditing(routine);
                  setEditorOpen(true);
                }}
              >
                Edit
              </button>
            </li>
          ))}
        </ul>
      )}
      <RoutineEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        routine={editing}
        bot={bot}
        bots={snapshot.data?.bots ?? [bot]}
        onSaved={() => void snapshot.refetch()}
      />
    </section>
  );
}

export function RoutinesPage() {
  const snapshot = useBotModeSnapshot();
  const rpc = useBotModeRpc();
  const bots = useOrderedBots(snapshot.data);
  const routines = snapshot.data?.routines ?? [];
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Routine | null>(null);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => void snapshot.refetch());

  const byBot = new Map<string, Routine[]>();
  for (const routine of routines) {
    const list = byBot.get(routine.botId) ?? [];
    list.push(routine);
    byBot.set(routine.botId, list);
  }
  const botIds = [...byBot.keys()].sort((a, b) => botName(a, bots).localeCompare(botName(b, bots)));

  return (
    <PageShell title="Routines" subtitle="Standing instructions on a schedule, plus when Bots check in and watch.">
      {snapshot.error && snapshot.data === undefined ? (
        <ErrorAlert
          message={errorText(snapshot.error, "Couldn’t load routines.")}
          onRetry={() => void snapshot.refetch()}
        />
      ) : snapshot.isPending && snapshot.data === undefined ? (
        <LoadingBlock label="Loading routines…" />
      ) : snapshot.data ? (
        <>
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="section-label">Routines</h2>
              <button
                type="button"
                className="openbot-button openbot-button-primary text-xs"
                onClick={() => {
                  setEditing(null);
                  setEditorOpen(true);
                }}
              >
                <IconPlus className="size-3.5" /> New routine
              </button>
            </div>
            {routines.length === 0 ? (
              <div className="openbot-card p-6 text-sm muted">
                No routines yet. A routine runs a standing instruction on its schedule and posts the result in the Bot’s conversation.
              </div>
            ) : (
              botIds.map((botId) => (
                <div key={botId} className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">{botName(botId, bots)}</h3>
                  {byBot.get(botId)!.map((routine) => (
                    <RoutineCard
                      key={routine.id}
                      routine={routine}
                      bots={bots}
                      onEdit={(value) => {
                        setEditing(value);
                        setEditorOpen(true);
                      }}
                      onChanged={() => void snapshot.refetch()}
                    />
                  ))}
                </div>
              ))
            )}
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="section-label">Chief of Staff schedule</h2>
            <SettingsForm settings={snapshot.data.settings} />
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="section-label">Bot proactivity</h2>
            {bots.length === 0 ? (
              <div className="openbot-card p-6 text-sm muted">No Bots yet.</div>
            ) : (
              bots.map((bot) => (
                <ProactivityEditor
                  key={bot.id}
                  bot={bot}
                  initial={snapshot.data?.proactivity[bot.id] ?? { enabled: true, focuses: [] }}
                />
              ))
            )}
          </section>
        </>
      ) : null}
      <RoutineEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        routine={editing}
        bot={null}
        bots={bots}
        onSaved={() => {
          void snapshot.refetch();
          void rpc.call("routines.list", null).catch(() => undefined);
        }}
      />
    </PageShell>
  );
}
