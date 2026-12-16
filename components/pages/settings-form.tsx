import { useEffect, useId, useState } from "react";
import { experimental_showErrorToast, useSdk } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { Bot, BotModeSettings, ProactivityFocus } from "../../contract";
import { errorText, useAcpAgents, useBotModeRpc } from "../../hooks/useBotModeData";
import { applySidebarMode, type SidebarMode } from "../../lib/sidebar-prefs";
import { FocusesEditor } from "../bots-panel";

export function SettingsForm({ settings }: { settings: BotModeSettings }) {
  const rpc = useBotModeRpc();
  const [proactivityEnabled, setProactivityEnabled] = useState(settings.proactivityEnabled);
  const [chiefBriefEnabled, setChiefBriefEnabled] = useState(settings.chiefBriefEnabled);
  const [briefHour, setBriefHour] = useState(String(settings.briefHour));
  const [briefDays, setBriefDays] = useState(settings.briefDays);
  const [checkinIntervalHours, setCheckinIntervalHours] = useState(String(settings.checkinIntervalHours));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hourId = useId();
  const daysId = useId();
  const intervalId = useId();

  useEffect(() => {
    setProactivityEnabled(settings.proactivityEnabled);
    setChiefBriefEnabled(settings.chiefBriefEnabled);
    setBriefHour(String(settings.briefHour));
    setBriefDays(settings.briefDays);
    setCheckinIntervalHours(String(settings.checkinIntervalHours));
  }, [settings]);

  const save = async () => {
    const hour = Number(briefHour);
    const interval = Number(checkinIntervalHours);
    const days = briefDays.trim();
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      setError("Brief hour must be a whole hour from 0 to 23.");
      return;
    }
    if (!days) {
      setError("Brief days need at least one day or range.");
      return;
    }
    if (!Number.isFinite(interval) || interval <= 0 || interval > 24 * 30) {
      setError("Check-in interval must be a positive number of hours.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rpc.call("settings.update", {
        proactivityEnabled,
        chiefBriefEnabled,
        briefHour: hour,
        briefDays: days,
        checkinIntervalHours: interval,
      });
      toast.success("Settings saved");
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save settings."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t save settings." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="openbot-card flex flex-col gap-4 p-5">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={proactivityEnabled}
          onChange={(event) => setProactivityEnabled(event.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Proactivity</span>
          <span className="block text-sm muted">Let Bots check in on what they watch.</span>
        </span>
      </label>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={chiefBriefEnabled}
          onChange={(event) => setChiefBriefEnabled(event.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Chief of Staff brief</span>
          <span className="block text-sm muted">Send one brief on what needs you.</span>
        </span>
      </label>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="flex flex-col gap-1" htmlFor={hourId}>
          <span className="text-sm font-medium">Brief hour</span>
          <input
            id={hourId}
            type="number"
            min={0}
            max={23}
            className="openbot-input"
            value={briefHour}
            onChange={(event) => setBriefHour(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1" htmlFor={daysId}>
          <span className="text-sm font-medium">Brief days</span>
          <input
            id={daysId}
            className="openbot-input"
            value={briefDays}
            placeholder="weekdays"
            onChange={(event) => setBriefDays(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1" htmlFor={intervalId}>
          <span className="text-sm font-medium">Check-in interval (hours)</span>
          <input
            id={intervalId}
            type="number"
            min={1}
            max={720}
            step="any"
            className="openbot-input"
            value={checkinIntervalHours}
            onChange={(event) => setCheckinIntervalHours(event.target.value)}
          />
        </label>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end">
        <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save settings"}
        </button>
      </div>
    </div>
  );
}

export function ProactivityEditor({ bot, initial }: { bot: Bot; initial: { enabled: boolean; focuses: ProactivityFocus[] } }) {
  const rpc = useBotModeRpc();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [focuses, setFocuses] = useState<ProactivityFocus[]>(initial.focuses);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();

  const save = async () => {
    const cleaned = focuses
      .map((focus) => ({ watch: focus.watch.trim(), lookFor: focus.lookFor.trim() }))
      .filter((focus) => focus.watch || focus.lookFor);
    if (cleaned.some((focus) => !focus.watch || !focus.lookFor)) {
      setError("Every focus needs both what to watch and what to look for.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rpc.call("proactivity.set", { botId: bot.id, enabled, focuses: cleaned });
      toast.success("Routine saved");
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save the routine."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t save the routine." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby={headingId} className="openbot-card flex flex-col gap-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="section-label">{bot.name}</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          Enabled
        </label>
      </div>
      <FocusesEditor focuses={focuses} onChange={setFocuses} />
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end">
        <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save routine"}
        </button>
      </div>
    </section>
  );
}


export function SidebarSettings() {
  const sdk = useSdk();
  const [busy, setBusy] = useState<SidebarMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = async (mode: SidebarMode) => {
    setBusy(mode);
    setError(null);
    try {
      await applySidebarMode(sdk.system.uiPreferences, mode);
      toast.success(mode === "openbot" ? "OpenBot sidebar on" : "bb sidebar on");
    } catch (cause) {
      setError(errorText(cause, "Couldn’t change the sidebar."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t change the sidebar." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h3 className="section-label">Sidebar</h3>
      <div className="openbot-card flex flex-col gap-3 p-5">
        <p className="text-sm muted">Choose which sidebar bb shows.</p>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            disabled={busy !== null}
            onClick={() => void apply("openbot")}
          >
            {busy === "openbot" ? "Switching…" : "Use OpenBot sidebar"}
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            disabled={busy !== null}
            onClick={() => void apply("classic")}
          >
            {busy === "classic" ? "Switching…" : "Use bb sidebar"}
          </button>
        </div>
      </div>
    </section>
  );
}

export function AcpAgentsSettings() {
  const rpc = useBotModeRpc();
  const agents = useAcpAgents();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const toggle = async (providerId: string, enabled: boolean) => {
    setBusyId(providerId);
    setActionError(null);
    try {
      await rpc.call("agents.setEnabled", { providerId, enabled });
      await agents.refetch();
    } catch (cause) {
      setActionError(errorText(cause, "Couldn’t update the ACP agent."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t update the ACP agent." });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h3 className="section-label">ACP agents</h3>
      <div className="openbot-card flex flex-col gap-3 p-5">
        <p className="text-sm muted">Bots run only on ACP agents connected to bb.</p>
        {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}
        {agents.error && agents.data === undefined ? (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">
              {errorText(agents.error, "Couldn’t load ACP agents.")}
            </p>
            <button type="button" className="openbot-button openbot-button-secondary" onClick={() => void agents.refetch()}>
              Retry
            </button>
          </div>
        ) : agents.isPending && agents.data === undefined ? (
          <p className="text-sm muted">Loading ACP agents…</p>
        ) : (agents.data ?? []).length === 0 ? (
          <p className="text-sm muted">No ACP agents are connected.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {(agents.data ?? []).map((agent) => (
              <li key={agent.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{agent.displayName}</span>
                  <span className="block text-xs muted">
                    {agent.id}
                    {agent.enabled ? (agent.available ? " · enabled" : " · unavailable") : " · disabled"}
                  </span>
                </span>
                <button
                  type="button"
                  className="openbot-button openbot-button-secondary shrink-0"
                  aria-label={`${agent.enabled ? "Disable" : "Enable"} ${agent.displayName}`}
                  disabled={busyId === agent.id}
                  onClick={() => void toggle(agent.id, !agent.enabled)}
                >
                  {busyId === agent.id ? "Saving…" : agent.enabled ? "Disable" : "Enable"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
