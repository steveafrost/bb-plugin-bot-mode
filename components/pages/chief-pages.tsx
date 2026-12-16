import { useEffect, useId, useState } from "react";
import { experimental_showErrorToast, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  Bot,
  BotModeSettings,
  ChiefAppEntry,
  ChiefCoverageEntry,
  ChiefHeldBackItem,
  ChiefLook,
  ChiefMadeOutput,
  ChiefRoute,
  ChiefState,
  ChiefTasks,
  NeedsYouItem,
} from "../../contract";
import {
  errorText,
  useBotModeRpc,
  useBotModeSnapshot,
  useNeedsYouOpen,
  useOrderedBots,
} from "../../hooks/useBotModeData";
import { BotOrb } from "../bot-orb";
import { IconArrowRight, IconBolt, IconCheck, IconClock, IconRefresh, IconX } from "../icons";
import { EmptyState, ErrorAlert, LoadingBlock, PageShell } from "./page-shell";

type Tab = "needs" | "tasks" | "made" | "settings";
type SettingsSection =
  | "bots"
  | "activity"
  | "closed"
  | "proactivity"
  | "schedule"
  | "apps"
  | "reach"
  | "instructions"
  | "usage";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "needs", label: "Needs you" },
  { id: "tasks", label: "Tasks" },
  { id: "made", label: "Made" },
  { id: "settings", label: "Settings" },
];

const SETTINGS_SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: "bots", label: "Bots" },
  { id: "activity", label: "Activity" },
  { id: "closed", label: "What it closed" },
  { id: "proactivity", label: "Proactivity" },
  { id: "schedule", label: "When it looks" },
  { id: "apps", label: "What it watches" },
  { id: "reach", label: "Reaching you" },
  { id: "instructions", label: "How it works" },
  { id: "usage", label: "Usage" },
];

const INTERVAL_CHOICES = [1, 2, 4, 6, 12, 24];

function showError(cause: unknown, fallback: string) {
  experimental_showErrorToast({ error: cause, fallbackMessage: fallback });
}

function formatWhen(value: number | null | undefined): string {
  if (!value) return "never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function useRpcData<T>(load: () => Promise<T>): {
  data: T | undefined;
  error: Error | null;
  isPending: boolean;
  refetch: () => void;
} {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [isPending, setIsPending] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setIsPending(true);
    load()
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (!cancelled) setIsPending(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  return { data, error, isPending, refetch: () => setTick((n) => n + 1) };
}

function botName(bots: Bot[], botId: string | null): string {
  if (!botId) return "OpenBot";
  return bots.find((bot) => bot.id === botId)?.name ?? botId;
}

function NeedsYouCard({
  item,
  bots,
  onResolved,
}: {
  item: NeedsYouItem;
  bots: Bot[];
  onResolved: () => void;
}) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [busy, setBusy] = useState(false);
  const bot = bots.find((entry) => entry.id === item.botId) ?? null;

  const resolve = async (status: "resolved" | "dismissed") => {
    setBusy(true);
    try {
      await rpc.call("needsYou.resolve", { id: item.id, status });
      toast.success(status === "resolved" ? "Marked resolved" : "Dismissed");
      onResolved();
    } catch (cause) {
      showError(cause, "Couldn’t update that item.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="openbot-card flex flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        {bot ? <BotOrb name={bot.name} seed={bot.avatar || bot.id} size={28} state="waiting" /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{item.title}</h3>
            {item.urgency === "now" ? (
              <span className="rounded-full border border-destructive px-2 py-0.5 text-[11px] text-destructive">Now</span>
            ) : null}
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">{item.kind}</span>
          </div>
          {item.detail ? <p className="mt-1 whitespace-pre-wrap text-sm muted">{item.detail}</p> : null}
          {bot ? <p className="mt-1 text-xs muted">From {bot.name}</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {item.threadId ? (
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            onClick={() => navigate.toThread(item.threadId!)}
          >
            <IconArrowRight aria-hidden="true" size={16} />
            Open conversation
          </button>
        ) : null}
        <button
          type="button"
          className="openbot-button openbot-button-primary"
          disabled={busy}
          onClick={() => void resolve("resolved")}
        >
          <IconCheck aria-hidden="true" size={16} />
          Resolve
        </button>
        <button
          type="button"
          className="openbot-button openbot-button-ghost"
          disabled={busy}
          onClick={() => void resolve("dismissed")}
        >
          <IconX aria-hidden="true" size={16} />
          Dismiss
        </button>
      </div>
    </li>
  );
}

function TasksTab({ bots }: { bots: Bot[] }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const tasks = useRpcData<ChiefTasks>(() => rpc.call("chief.tasks.list", null));

  if (tasks.error && tasks.data === undefined) {
    return <ErrorAlert message={errorText(tasks.error, "Couldn’t load tasks.")} onRetry={tasks.refetch} />;
  }
  if (tasks.isPending && tasks.data === undefined) return <LoadingBlock label="Loading tasks…" />;
  const data = tasks.data ?? { needsYou: [], beingHandled: [], doneToday: [] };
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="section-label">Needs you</h2>
        {data.needsYou.length === 0 ? (
          <div className="openbot-card p-6 text-sm muted">Nothing needs you.</div>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.needsYou.map((item) => (
              <NeedsYouCard key={item.id} item={item} bots={bots} onResolved={tasks.refetch} />
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="section-label">Being handled</h2>
        {data.beingHandled.length === 0 ? (
          <div className="openbot-card p-6 text-sm muted">No Bot is busy right now.</div>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.beingHandled.map((entry) => (
              <li key={`${entry.botId}:${entry.threadId}`} className="openbot-card flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{entry.title ?? "Untitled conversation"}</p>
                  <p className="text-xs muted">
                    {entry.botName}
                    {entry.status ? ` · ${entry.status}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  className="openbot-button openbot-button-secondary"
                  onClick={() => navigate.toThread(entry.threadId)}
                >
                  <IconArrowRight aria-hidden="true" size={16} />
                  Open
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="section-label">Done today</h2>
        {data.doneToday.length === 0 ? (
          <div className="openbot-card p-6 text-sm muted">Nothing closed today.</div>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.doneToday.map((item) => (
              <li key={item.id} className="openbot-card flex items-center gap-3 p-3 text-sm">
                <IconCheck aria-hidden="true" size={16} />
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                <span className="text-xs muted">{botName(bots, item.botId)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function MadeTab({ bots }: { bots: Bot[] }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const made = useRpcData<ChiefMadeOutput>(() => rpc.call("chief.made.list", null));

  if (made.error && made.data === undefined) {
    return <ErrorAlert message={errorText(made.error, "Couldn’t load what your Bots made.")} onRetry={made.refetch} />;
  }
  if (made.isPending && made.data === undefined) return <LoadingBlock label="Loading what your Bots made…" />;
  const items = made.data?.items ?? [];
  if (items.length === 0) {
    return (
      <EmptyState
        title="Nothing made yet"
        description="Artifacts your covered Bots create show up here."
        action={
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            onClick={() => navigate.toPluginPanel("openbot", { subPath: "artifacts" })}
          >
            Open artifacts
          </button>
        }
      />
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={item.artifactId} className="openbot-card flex items-center gap-3 p-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{item.title}</p>
            <p className="text-xs muted">
              {item.kind} · {item.botName ?? botName(bots, item.botId)} · updated {formatWhen(item.updatedAt)}
            </p>
          </div>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            onClick={() => navigate.toPluginPanel("openbot", { subPath: "artifacts" })}
          >
            <IconArrowRight aria-hidden="true" size={16} />
            Open artifacts
          </button>
        </li>
      ))}
    </ul>
  );
}

function CoverageSection({
  state,
  bots,
  onSaved,
}: {
  state: ChiefState;
  bots: Bot[];
  onSaved: () => void;
}) {
  const rpc = useBotModeRpc();
  const [busyId, setBusyId] = useState<string | null>(null);
  const labelled = bots.filter((bot) => !bot.isChief);
  const entryFor = (botId: string): ChiefCoverageEntry =>
    state.coverage.find((entry) => entry.botId === botId) ?? { botId, covered: true, route: "direct" };

  const save = async (botId: string, patch: Partial<ChiefCoverageEntry>) => {
    setBusyId(botId);
    try {
      const next = labelled.map((bot) => {
        const entry = entryFor(bot.id);
        return bot.id === botId ? { ...entry, ...patch } : entry;
      });
      await rpc.call("chief.coverage.set", { bots: next });
      onSaved();
    } catch (cause) {
      showError(cause, "Couldn’t save coverage.");
    } finally {
      setBusyId(null);
    }
  };

  if (labelled.length === 0) {
    return <div className="openbot-card p-6 text-sm muted">No Bots yet. Your Chief of Staff covers every Bot you add.</div>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm muted">
        Your Chief of Staff covers every Bot unless you switch it off. Each covered Bot either reports to your Chief
        of Staff or reaches you directly.
      </p>
      <ul className="flex flex-col gap-2">
        {labelled.map((bot) => {
          const entry = entryFor(bot.id);
          const id = `chief-covered-${bot.id}`;
          return (
            <li key={bot.id} className="openbot-card flex flex-wrap items-center gap-3 p-3">
              <label className="flex min-w-0 flex-1 items-center gap-3" htmlFor={id}>
                <input
                  id={id}
                  type="checkbox"
                  checked={entry.covered}
                  disabled={busyId === bot.id}
                  onChange={(event) => void save(bot.id, { covered: event.target.checked })}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{bot.name}</span>
                  <span className="block truncate text-xs muted">{bot.role || "Bot"}</span>
                </span>
              </label>
              <label className="flex items-center gap-2 text-xs muted">
                <span className="sr-only">{`Route for ${bot.name}`}</span>
                <select
                  aria-label={`Route for ${bot.name}`}
                  className="openbot-input"
                  value={entry.route}
                  disabled={busyId === bot.id || !entry.covered}
                  onChange={(event) => void save(bot.id, { route: event.target.value as ChiefRoute })}
                >
                  <option value="chief">Reports to your Chief of Staff</option>
                  <option value="direct">Reaches you directly</option>
                </select>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ActivitySection() {
  const rpc = useBotModeRpc();
  const looks = useRpcData<ChiefLook[]>(() => rpc.call("chief.looks.list", null));
  if (looks.error && looks.data === undefined) {
    return <ErrorAlert message={errorText(looks.error, "Couldn’t load activity.")} onRetry={looks.refetch} />;
  }
  if (looks.isPending && looks.data === undefined) return <LoadingBlock label="Loading activity…" />;
  const items = looks.data ?? [];
  if (items.length === 0) {
    return (
      <div className="openbot-card p-6 text-sm muted">
        No looks yet. Your Chief of Staff looks on its schedule or when you press Look now.
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {items.map((look) => (
        <li key={look.id} className="openbot-card flex items-start gap-3 p-3">
          <IconClock aria-hidden="true" size={16} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {look.trigger === "brief"
                ? "Morning brief"
                : look.trigger === "look-now"
                  ? "Look now"
                  : look.trigger === "bot-raised"
                    ? "A Bot raised something"
                    : "Scheduled look"}
            </p>
            <p className="text-xs muted">
              {formatWhen(look.startedAt)} · {look.bots.length} {look.bots.length === 1 ? "Bot" : "Bots"}
            </p>
            {look.note ? <p className="mt-1 text-xs muted">{look.note}</p> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function ClosedSection({ bots }: { bots: Bot[] }) {
  const rpc = useBotModeRpc();
  const held = useRpcData<ChiefHeldBackItem[]>(() => rpc.call("chief.heldBack.list", null));
  const [busyId, setBusyId] = useState<string | null>(null);

  const raise = async (itemId: string) => {
    setBusyId(itemId);
    try {
      await rpc.call("chief.heldBack.raise", { itemId });
      toast.success("Raised to you");
      held.refetch();
    } catch (cause) {
      showError(cause, "Couldn’t raise that item.");
    } finally {
      setBusyId(null);
    }
  };

  if (held.error && held.data === undefined) {
    return <ErrorAlert message={errorText(held.error, "Couldn’t load what it closed.")} onRetry={held.refetch} />;
  }
  if (held.isPending && held.data === undefined) return <LoadingBlock label="Loading what it closed…" />;
  const items = held.data ?? [];
  if (items.length === 0) {
    return (
      <div className="openbot-card p-6 text-sm muted">
        Nothing held back. Items a reporting Bot raises for today wait here until your Chief of Staff brings them to
        you.
      </div>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={item.id} className="openbot-card flex flex-wrap items-start gap-3 p-3">
          <div className="min-w-[12rem] flex-1">
            <p className="text-sm font-medium">{item.title}</p>
            {item.detail ? <p className="mt-1 whitespace-pre-wrap text-xs muted">{item.detail}</p> : null}
            <p className="mt-1 text-xs muted">
              {botName(bots, item.botId)} · {item.kind} · {formatWhen(item.createdAt)}
            </p>
          </div>
          {item.raised ? (
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">Raised to you</span>
          ) : (
            <button
              type="button"
              className="openbot-button openbot-button-secondary"
              disabled={busyId === item.id}
              onClick={() => void raise(item.id)}
            >
              <IconBolt aria-hidden="true" size={16} />
              Raise anyway
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function ScheduleSection({ state, onSaved }: { state: ChiefState; onSaved: () => void }) {
  const rpc = useBotModeRpc();
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState(state.briefDays);
  const hourId = useId();
  const daysId = useId();
  const intervalId = useId();

  useEffect(() => {
    setDays(state.briefDays);
  }, [state.briefDays]);

  const save = async (patch: Record<string, boolean | number | string>, fallback: string) => {
    setBusy(true);
    try {
      await rpc.call("chief.schedule.set", patch);
      toast.success("Schedule saved");
      onSaved();
    } catch (cause) {
      showError(cause, fallback);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="openbot-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="text-sm font-medium">Looks</p>
          <p className="text-xs muted">
            Last look {formatWhen(state.lastLookAt)} · next look {state.paused ? "paused" : formatWhen(state.nextLookAt)}
          </p>
        </div>
        <button
          type="button"
          className="openbot-button openbot-button-secondary"
          disabled={busy}
          onClick={() => void save({ paused: !state.paused }, "Couldn’t pause or resume looks.")}
        >
          {state.paused ? "Resume looks" : "Pause looks"}
        </button>
      </div>
      <div className="openbot-card flex flex-col gap-3 p-4">
        <label className="flex flex-col gap-1 text-sm" htmlFor={intervalId}>
          <span className="font-medium">How often it looks</span>
          <select
            id={intervalId}
            className="openbot-input"
            value={String(state.intervalHours)}
            disabled={busy}
            onChange={(event) =>
              void save({ intervalHours: Number(event.target.value) }, "Couldn’t save how often it looks.")
            }
          >
            {[...new Set([...INTERVAL_CHOICES, state.intervalHours])]
              .sort((a, b) => a - b)
              .map((hours) => (
                <option key={hours} value={hours}>
                  Every {hours} {hours === 1 ? "hour" : "hours"}
                </option>
              ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={state.briefEnabled}
            disabled={busy}
            onChange={(event) => void save({ briefEnabled: event.target.checked }, "Couldn’t save the morning brief.")}
          />
          Send a morning brief
        </label>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm" htmlFor={hourId}>
            <span className="muted">Brief hour</span>
            <input
              id={hourId}
              className="openbot-input w-24"
              type="number"
              min={0}
              max={23}
              value={state.briefHour}
              disabled={busy}
              onChange={(event) => {
                const hour = Number(event.target.value);
                if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
                  void save({ briefHour: hour }, "Couldn’t save the brief hour.");
                }
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm" htmlFor={daysId}>
            <span className="muted">Brief days</span>
            <input
              id={daysId}
              className="openbot-input w-48"
              value={days}
              disabled={busy}
              onChange={(event) => setDays(event.target.value)}
              onBlur={() => {
                const trimmed = days.trim();
                if (trimmed && trimmed !== state.briefDays) {
                  void save({ briefDays: trimmed }, "Couldn’t save the brief days.");
                }
              }}
            />
          </label>
        </div>
        <p className="text-xs muted">
          Day ranges use weekdays, daily, or lists like mon,wed,fri. A reporting Bot raising something wakes your
          Chief of Staff at most once an hour.
        </p>
      </div>
    </div>
  );
}

function AppsSection({ state, onSaved }: { state: ChiefState; onSaved: () => void }) {
  const rpc = useBotModeRpc();
  const [busyId, setBusyId] = useState<string | null>(null);
  const apps: ChiefAppEntry[] = state.apps;

  const save = async (appId: string, enabled: boolean) => {
    setBusyId(appId);
    try {
      await rpc.call("chief.apps.set", { apps: [{ appId, enabled }] });
      onSaved();
    } catch (cause) {
      showError(cause, "Couldn’t save the app switch.");
    } finally {
      setBusyId(null);
    }
  };

  if (apps.length === 0) {
    return (
      <div className="openbot-card p-6 text-sm muted">
        No apps connected. Your Chief of Staff reads an app only with your own account and only through read actions.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm muted">
        Your Chief of Staff reads these apps only through actions that read, with your own account. Switch off any it
        should leave alone.
      </p>
      <ul className="flex flex-col gap-2">
        {apps.map((app) => (
          <li key={app.appId} className="openbot-card flex items-center gap-3 p-3">
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <input
                type="checkbox"
                checked={app.enabled}
                disabled={busyId === app.appId}
                onChange={(event) => void save(app.appId, event.target.checked)}
              />
              <span className="truncate text-sm font-medium">{app.title}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function InstructionsSection({ state, onSaved }: { state: ChiefState; onSaved: () => void }) {
  const rpc = useBotModeRpc();
  const [text, setText] = useState(state.instructions);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setText(state.instructions);
  }, [state.instructions, state.instructionVersion]);

  const save = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      showError(new Error("Instructions cannot be empty."), "Give the Chief of Staff instructions.");
      return;
    }
    setBusy(true);
    try {
      await rpc.call("chief.instructions.save", { text: trimmed });
      toast.success("Instructions saved");
      onSaved();
    } catch (cause) {
      showError(cause, "Couldn’t save the instructions.");
    } finally {
      setBusy(false);
    }
  };

  const restore = async (version: number) => {
    setBusy(true);
    try {
      await rpc.call("chief.instructions.restore", { version });
      toast.success(`Using version ${version}`);
      onSaved();
    } catch (cause) {
      showError(cause, "Couldn’t restore that version.");
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await rpc.call("chief.instructions.reset", null);
      toast.success("Instructions reset");
      onSaved();
    } catch (cause) {
      showError(cause, "Couldn’t reset the instructions.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-2 text-sm">
        <span className="font-medium">Chief of Staff instructions</span>
        <textarea
          className="openbot-textarea min-h-[10rem]"
          value={text}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="openbot-button openbot-button-primary" disabled={busy} onClick={() => void save()}>
          Save instructions
        </button>
        <button type="button" className="openbot-button openbot-button-secondary" disabled={busy} onClick={() => void reset()}>
          <IconRefresh aria-hidden="true" size={16} />
          Reset to default
        </button>
      </div>
      <section className="flex flex-col gap-2">
        <h3 className="section-label">Version history</h3>
        <ul className="flex flex-col gap-2">
          {[...state.instructionVersions].reverse().map((version) => (
            <li key={version.version} className="openbot-card flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-[10rem] flex-1">
                <p className="text-sm font-medium">
                  Version {version.version}
                  {version.version === state.instructionVersion ? " · in use" : ""}
                </p>
                <p className="text-xs muted">
                  {formatWhen(version.createdAt)} · {version.note}
                </p>
              </div>
              {version.version === state.instructionVersion ? null : (
                <button
                  type="button"
                  className="openbot-button openbot-button-secondary"
                  disabled={busy}
                  onClick={() => void restore(version.version)}
                >
                  Use this
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function ProactivitySection({ settings }: { settings: BotModeSettings }) {
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const [busy, setBusy] = useState(false);

  const toggle = async (next: boolean) => {
    setBusy(true);
    try {
      await rpc.call("settings.update", { proactivityEnabled: next });
      toast.success(next ? "Proactivity on" : "Proactivity off");
      await snapshot.refetch();
    } catch (cause) {
      showError(cause, "Couldn’t change proactivity.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="openbot-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="text-sm font-medium">Proactivity from all your Bots</p>
          <p className="text-xs muted">
            One switch for routines, scheduled looks, and the morning brief. Focuses live on each Bot's page.
          </p>
        </div>
        <button
          type="button"
          className={`openbot-button ${settings.proactivityEnabled ? "openbot-button-secondary" : "openbot-button-primary"}`}
          disabled={busy}
          onClick={() => void toggle(!settings.proactivityEnabled)}
        >
          {settings.proactivityEnabled ? "Turn proactivity off" : "Turn proactivity on"}
        </button>
      </div>
    </div>
  );
}

function UsageSection({
  state,
  looks,
  heldBack,
  bots,
}: {
  state: ChiefState;
  looks: ChiefLook[];
  heldBack: ChiefHeldBackItem[];
  bots: Bot[];
}) {
  const weekAgo = Date.now() - 7 * 24 * 3_600_000;
  const looksThisWeek = looks.filter((look) => look.startedAt >= weekAgo).length;
  const raised = heldBack.filter((item) => item.raised).length;
  return (
    <ul className="flex flex-col gap-2">
      <li className="openbot-card flex items-center justify-between p-3 text-sm">
        <span>Looks in the last 7 days</span>
        <span className="font-medium">{looksThisWeek}</span>
      </li>
      <li className="openbot-card flex items-center justify-between p-3 text-sm">
        <span>The last look counts once against your allowance</span>
        <span className="font-medium">{formatWhen(state.lastLookAt)}</span>
      </li>
      <li className="openbot-card flex items-center justify-between p-3 text-sm">
        <span>Bots covered</span>
        <span className="font-medium">
          {state.coverage.filter((entry) => entry.covered).length} of {bots.filter((bot) => !bot.isChief).length}
        </span>
      </li>
      <li className="openbot-card flex items-center justify-between p-3 text-sm">
        <span>Apps watched</span>
        <span className="font-medium">{state.apps.filter((app) => app.enabled).length}</span>
      </li>
      <li className="openbot-card flex items-center justify-between p-3 text-sm">
        <span>Held back items raised to you</span>
        <span className="font-medium">{raised}</span>
      </li>
    </ul>
  );
}

function SettingsTab({ bots }: { bots: Bot[] }) {
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const navigate = useBbNavigate();
  const [section, setSection] = useState<SettingsSection>("bots");
  const state = useRpcData<ChiefState>(() => rpc.call("chief.state", null));
  const looks = useRpcData<ChiefLook[]>(() => rpc.call("chief.looks.list", null));
  const held = useRpcData<ChiefHeldBackItem[]>(() => rpc.call("chief.heldBack.list", null));

  const reloadStates = () => {
    state.refetch();
    looks.refetch();
    held.refetch();
  };

  if (state.error && state.data === undefined) {
    return <ErrorAlert message={errorText(state.error, "Couldn’t load Chief of Staff settings.")} onRetry={state.refetch} />;
  }
  if (state.isPending && state.data === undefined) return <LoadingBlock label="Loading Chief of Staff settings…" />;
  const chiefState = state.data;
  if (!chiefState) return null;
  const chief = bots.find((bot) => bot.isChief) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Chief of Staff settings">
        {SETTINGS_SECTIONS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={section === entry.id}
            className={`openbot-button openbot-button-sm ${section === entry.id ? "openbot-button-secondary" : "openbot-button-ghost"}`}
            onClick={() => setSection(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {section === "bots" ? <CoverageSection state={chiefState} bots={bots} onSaved={state.refetch} /> : null}
      {section === "activity" ? <ActivitySection /> : null}
      {section === "closed" ? <ClosedSection bots={bots} /> : null}
      {section === "proactivity" && snapshot.data ? <ProactivitySection settings={snapshot.data.settings} /> : null}
      {section === "schedule" ? <ScheduleSection state={chiefState} onSaved={state.refetch} /> : null}
      {section === "apps" ? <AppsSection state={chiefState} onSaved={state.refetch} /> : null}
      {section === "reach" ? (
        <div className="openbot-card flex flex-col gap-3 p-4 text-sm">
          <div>
            <p className="font-medium">Your Chief of Staff reaches you in OpenBot</p>
            <p className="muted">
              It posts in its own conversation, briefs you on its schedule, and puts what needs you in your needs-you
              list. Items marked Now count toward OpenBot’s needs-you badge straight away; Today items wait for its
              next look. There is no email, Slack, or Teams delivery on this machine — push notifications come from
              bb’s own devices and notification settings.
            </p>
          </div>
          <button
            type="button"
            className="openbot-button openbot-button-secondary openbot-button-sm self-start"
            onClick={() => navigate.experimental_toSettings({ section: "devices" })}
          >
            Open bb devices
          </button>
        </div>
      ) : null}
      {section === "instructions" ? (
        <div className="flex flex-col gap-4">
          <div className="openbot-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p className="text-sm font-medium">Chief of Staff Bot</p>
              <p className="text-xs muted">{chief ? chief.name : "No Bot holds the role yet"}</p>
            </div>
            {chief ? (
              <button
                type="button"
                className="openbot-button openbot-button-secondary"
                onClick={() => navigate.toPluginPanel("openbot", { subPath: `bots/${chief.id}` })}
              >
                <IconArrowRight aria-hidden="true" size={16} />
                Open the Bot
              </button>
            ) : null}
          </div>
          <InstructionsSection state={chiefState} onSaved={reloadStates} />
        </div>
      ) : null}
      {section === "usage" ? (
        <UsageSection
          state={chiefState}
          looks={looks.data ?? []}
          heldBack={held.data ?? []}
          bots={bots}
        />
      ) : null}
    </div>
  );
}

export function ChiefOfStaffPage() {
  const snapshot = useBotModeSnapshot();
  const bots = useOrderedBots(snapshot.data);
  const needsYou = useNeedsYouOpen();
  const navigate = useBbNavigate();
  const rpc = useBotModeRpc();
  const [tab, setTab] = useState<Tab>("needs");
  const [looking, setLooking] = useState(false);
  const chief = bots.find((bot) => bot.isChief) ?? null;
  const bindings = snapshot.data?.bindings ?? [];
  const chiefThread =
    bindings.find((binding) => binding.botId === chief?.id && binding.isMain)?.threadId ??
    bindings.find((binding) => binding.botId === chief?.id)?.threadId ??
    null;
  const proactivityOff = snapshot.data ? !snapshot.data.settings.proactivityEnabled : false;

  const lookNow = async () => {
    setLooking(true);
    try {
      await rpc.call("chief.lookNow", null);
      toast.success("Chief of Staff is looking now");
    } catch (cause) {
      showError(cause, "Couldn’t start a look.");
    } finally {
      setLooking(false);
    }
  };

  return (
    <PageShell
      title="Chief of Staff"
      subtitle="Your front door: what needs you, what your Bots are doing, and what they made."
      actions={
        <>
          <button
            type="button"
            className="openbot-button openbot-button-primary"
            disabled={looking || !chief}
            onClick={() => void lookNow()}
          >
            <IconBolt aria-hidden="true" size={16} />
            {looking ? "Looking…" : "Look now"}
          </button>
          {chiefThread ? (
            <button
              type="button"
              className="openbot-button openbot-button-secondary"
              onClick={() => navigate.toThread(chiefThread)}
            >
              <IconArrowRight aria-hidden="true" size={16} />
              Open conversation
            </button>
          ) : null}
        </>
      }
    >
      {proactivityOff ? (
        <div className="openbot-card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <span>Proactivity is off. Routines, looks, and briefs wait until you turn it back on.</span>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            onClick={() => navigate.toPluginPanel("openbot", { subPath: "routines" })}
          >
            Open routines
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Chief of Staff sections">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            className={`openbot-button openbot-button-sm ${tab === entry.id ? "openbot-button-secondary" : "openbot-button-ghost"}`}
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === "needs" ? (
        <section className="flex flex-col gap-3">
          <h2 className="section-label">Needs you</h2>
          {needsYou.error && needsYou.data === undefined ? (
            <ErrorAlert
              message={errorText(needsYou.error, "Couldn’t load what needs you.")}
              onRetry={() => void needsYou.refetch()}
            />
          ) : needsYou.isPending && needsYou.data === undefined ? (
            <LoadingBlock label="Loading what needs you…" />
          ) : (needsYou.data ?? []).length === 0 ? (
            <div className="openbot-card p-6 text-sm muted">Nothing needs you.</div>
          ) : (
            <ul className="flex flex-col gap-3">
              {(needsYou.data ?? []).map((item) => (
                <NeedsYouCard
                  key={item.id}
                  item={item}
                  bots={bots}
                  onResolved={() => {
                    void needsYou.refetch();
                    void snapshot.refetch();
                  }}
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}
      {tab === "tasks" ? <TasksTab bots={bots} /> : null}
      {tab === "made" ? <MadeTab bots={bots} /> : null}
      {tab === "settings" ? <SettingsTab bots={bots} /> : null}
    </PageShell>
  );
}
