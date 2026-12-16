import { useEffect, useId, useMemo, useState } from "react";
import {
  experimental_NewThreadComposer,
  experimental_showErrorToast,
  experimental_useProviders,
  useBbContext,
  useBbNavigate,
  useSdk,
  type NewThreadRequest,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { App, Bot } from "../../contract";
import {
  errorText,
  useAcpAgents,
  useBotModeRpc,
  useBotModeSnapshot,
  useNeedsYouOpen,
  useOrderedBots,
} from "../../hooks/useBotModeData";
import { setOpenBotSection, sectionFromLocation } from "../../lib/route-view";
import { sectionForSubPath, type SectionId } from "../../lib/sections";
import { ensureSidebarMode } from "../../lib/sidebar-prefs";
import { BotOrb } from "../bot-orb";
import { IconArrowRight, IconCheck, IconX } from "../icons";
import { AppsPage } from "./apps-pages";
import { ChiefOfStaffPage } from "./chief-pages";
import { BotActivityCard, BotApprovalsCard } from "./activity-pages";
import { ArtifactsPage } from "./artifacts-pages";
import { MemoryPage, MemorySourcesCard } from "./memory-pages";
import { BotRoutinesCard, RoutinesPage } from "./routines-pages";
import { BotSkillsCard, SkillsPage } from "./skills-pages";
import { EmptyState, ErrorAlert, LoadingBlock, PageShell } from "./page-shell";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { AcpAgentsSettings, ProactivityEditor, SettingsForm, SidebarSettings } from "./settings-form";

// JSX reads a lowercase tag as an intrinsic element, so the SDK component needs a capitalised alias.
const NewThreadComposer = experimental_NewThreadComposer;

function botById(bots: Bot[], id: string | null | undefined): Bot | undefined {
  if (!id) return undefined;
  return bots.find((bot) => bot.id === id);
}

function sortBots(bots: Bot[]): Bot[] {
  return [...bots].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order || a.name.localeCompare(b.name),
  );
}

function BotPinButton({ bot, onChanged }: { bot: Bot; onChanged?: () => void }) {
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      await rpc.call("bots.update", { botId: bot.id, pinned: !bot.pinned });
      await snapshot.refetch();
      onChanged?.();
    } catch (cause) {
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t update the Bot." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className="openbot-button openbot-button-ghost openbot-button-sm shrink-0"
      aria-label={bot.pinned ? `Unpin ${bot.name}` : `Pin ${bot.name}`}
      disabled={busy}
      onClick={() => void toggle()}
    >
      {bot.pinned ? "Unpin" : "Pin"}
    </button>
  );
}

function useOffNotice() {
  const snapshot = useBotModeSnapshot();
  const navigate = useBbNavigate();
  const off = snapshot.data ? !snapshot.data.settings.proactivityEnabled : false;
  return {
    off,
    notice: off ? (
      <div className="openbot-card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <span>Proactivity is off. Routines wait until you turn it back on.</span>
        <button
          type="button"
          className="openbot-button openbot-button-secondary"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: "routines" })}
        >
          Open routines
        </button>
      </div>
    ) : null,
  };
}

function ChatsPage() {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  // This page is only reached by opening the OpenBot plugin panel from bb's
  // own navigation. Treat that as intent to use OpenBot: switch the exclusive
  // sidebar slots, then leave the panel for the conversation surface instead
  // of showing a placeholder that never advances.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await ensureSidebarMode(sdk.system.uiPreferences, "openbot");
        if (!cancelled) navigate.toCompose();
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, navigate, sdk]);

  return (
    <PageShell title="Chats" subtitle="Your conversations live in the sidebar.">
      {error ? (
        <div className="flex flex-col items-start gap-3">
          <ErrorAlert message={errorText(error, "Couldn’t switch to the OpenBot sidebar.")} />
          <button className="openbot-button openbot-button-secondary" type="button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <p role="status" className="text-sm muted">
          Switching to the OpenBot sidebar…
        </p>
      )}
    </PageShell>
  );
}

function NewConversationPage({ botId }: { botId: string | null }) {
  const snapshot = useBotModeSnapshot();
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const context = useBbContext();
  const bots = useOrderedBots(snapshot.data);
  const providers = experimental_useProviders();
  const [error, setError] = useState<string | null>(null);
  const bot = botById(bots, botId);
  const acpProviders = providers.providers.filter(
    (provider) => provider.family === "acp" || provider.id.startsWith("acp-"),
  );
  const defaultProviderId = bot
    ? bot.agentProviderId ?? acpProviders.find((provider) => provider.available)?.id
    : undefined;

  const start = async (target: Bot, request: NewThreadRequest) => {
    setError(null);
    try {
      const hasMain = (snapshot.data?.bindings ?? []).some(
        (binding) => binding.botId === target.id && binding.isMain,
      );
      const started = await rpc.call("threads.start", {
        botId: target.id,
        request,
        makeMain: !hasMain,
      });
      void snapshot.refetch();
      navigate.toThread(started.threadId);
    } catch (cause) {
      setError(errorText(cause, "Couldn’t start the conversation."));
      throw cause;
    }
  };

  if (snapshot.isPending && snapshot.data === undefined) {
    return (
      <PageShell title="New conversation">
        <LoadingBlock label="Loading Bots…" />
      </PageShell>
    );
  }

  if (botId && !bot) {
    return (
      <PageShell title="Bot not found" subtitle="This Bot is no longer available.">
        <button
          type="button"
          className="openbot-button openbot-button-secondary self-start"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: "new" })}
        >
          Choose another Bot
        </button>
      </PageShell>
    );
  }

  if (!bot) {
    return (
      <PageShell title="New conversation" subtitle="Choose the Bot to talk with.">
        {bots.length === 0 ? (
          <EmptyState
            title="No Bots yet"
            description="Create a Bot before starting a conversation."
            action={
              <button
                type="button"
                className="openbot-button openbot-button-primary"
                onClick={() => navigate.toPluginPanel("openbot", { subPath: "bots/new" })}
              >
                New Bot
              </button>
            }
          />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {bots.map((candidate) => (
              <li key={candidate.id}>
                <button
                  type="button"
                  className="openbot-card flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-foreground/5"
                  onClick={() => navigate.toPluginPanel("openbot", { subPath: `new/${encodeURIComponent(candidate.id)}` })}
                >
                  <BotOrb name={candidate.name} seed={candidate.avatar || candidate.id} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="text-sm font-semibold">{candidate.name}</span>
                    <span className="mt-1 block text-sm muted">{candidate.role || "No role set."}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PageShell>
    );
  }

  return (
    <PageShell
      title="New conversation"
      subtitle={`Talk with ${bot.name}.`}
      actions={
        <button
          type="button"
          className="openbot-button openbot-button-ghost"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: `bots/${encodeURIComponent(bot.id)}` })}
        >
          {bot.name}
        </button>
      }
    >
      <div className="flex items-center gap-3">
        <BotOrb name={bot.name} seed={bot.avatar || bot.id} size={40} />
        <div className="min-w-0 text-sm">
          <p className="font-semibold">{bot.name}</p>
          <p className="muted">{bot.role || "No role set."}</p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="openbot-card overflow-hidden p-3">
        <NewThreadComposer
          defaultProjectId={context.projectId ?? undefined}
          defaultProviderId={defaultProviderId}
          layout="document"
          placeholder={`Message ${bot.name}…`}
          draftKey={`bot-mode:${bot.id}`}
          onSubmit={(request) => start(bot, request)}
        />
      </div>
    </PageShell>
  );
}

function BotTemplatesPanel({ onCreate, busyId }: { onCreate: (templateId: string) => void; busyId: string | null }) {
  const rpc = useBotModeRpc();
  const [templates, setTemplates] = useState<Array<{ id: string; title: string; role: string; description: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void rpc
      .call("bots.templates", null)
      .then((rows) => {
        if (!cancelled) setTemplates(rows);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorText(cause, "Couldn’t load Bot templates."));
      });
    return () => {
      cancelled = true;
    };
  }, [rpc]);

  if (error) return <ErrorAlert message={error} />;
  if (templates.length === 0) return <LoadingBlock label="Loading templates…" />;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {templates.map((template) => (
        <li key={template.id} className="openbot-card flex flex-col gap-2 p-4">
          <div>
            <p className="text-sm font-semibold">{template.title}</p>
            <p className="mt-1 text-sm muted">{template.description}</p>
          </div>
          <div>
            <button
              type="button"
              className="openbot-button openbot-button-secondary"
              aria-label={`Use ${template.title} template`}
              disabled={busyId !== null}
              onClick={() => onCreate(template.id)}
            >
              {busyId === template.id ? "Creating…" : "Use template"}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function BotsPage() {
  const snapshot = useBotModeSnapshot();
  const needsYou = useNeedsYouOpen();
  const bots = useOrderedBots(snapshot.data);
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [tab, setTab] = useState<"bots" | "templates">("bots");
  const [showArchived, setShowArchived] = useState(false);
  const [busyTemplate, setBusyTemplate] = useState<string | null>(null);
  const waiting = useMemo(() => {
    const set = new Set<string>();
    for (const item of needsYou.data ?? []) if (item.botId) set.add(item.botId);
    return set;
  }, [needsYou.data]);
  const allBots = useMemo(() => sortBots(snapshot.data?.bots ?? []), [snapshot.data]);
  const archivedCount = allBots.filter((bot) => bot.archived).length;
  const listed = showArchived ? allBots : bots;

  const useTemplate = async (templateId: string) => {
    const templates = await rpc.call("bots.templates", null);
    const template = templates.find((entry) => entry.id === templateId);
    if (!template) return;
    setBusyTemplate(templateId);
    try {
      const bot = await rpc.call("bots.create", {
        name: template.title,
        role: template.role,
        instructions: template.instructions,
        avatar: template.avatar,
      });
      toast.success("Bot created from template");
      await snapshot.refetch();
      navigate.toPluginPanel("openbot", { subPath: `bots/${encodeURIComponent(bot.id)}` });
    } catch (cause) {
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t create the Bot." });
    } finally {
      setBusyTemplate(null);
    }
  };

  return (
    <PageShell
      title="Bots"
      subtitle="Each Bot has its own instructions, memory, and conversations."
      actions={
        <button
          type="button"
          className="openbot-button openbot-button-primary"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: "bots/new" })}
        >
          New Bot
        </button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1" role="tablist" aria-label="Bots view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "bots"}
            className={`openbot-button ${tab === "bots" ? "openbot-button-secondary" : "openbot-button-ghost"}`}
            onClick={() => setTab("bots")}
          >
            Bots
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "templates"}
            className={`openbot-button ${tab === "templates" ? "openbot-button-secondary" : "openbot-button-ghost"}`}
            onClick={() => setTab("templates")}
          >
            Templates
          </button>
        </div>
        {tab === "bots" && archivedCount > 0 ? (
          <button
            type="button"
            className="openbot-button openbot-button-ghost openbot-button-sm"
            aria-pressed={showArchived}
            onClick={() => setShowArchived((value) => !value)}
          >
            {showArchived ? "Hide archived" : `Show archived (${archivedCount})`}
          </button>
        ) : null}
      </div>
      {tab === "templates" ? (
        <BotTemplatesPanel busyId={busyTemplate} onCreate={(templateId) => void useTemplate(templateId)} />
      ) : snapshot.error && snapshot.data === undefined ? (
        <ErrorAlert
          message={errorText(snapshot.error, "Couldn’t load Bots.")}
          onRetry={() => void snapshot.refetch()}
        />
      ) : snapshot.isPending && snapshot.data === undefined ? (
        <LoadingBlock label="Loading Bots…" />
      ) : listed.length === 0 ? (
        <EmptyState
          title="No Bots yet"
          description="Create a Bot to give it a job, a memory, and conversations."
          action={
            <button
              type="button"
              className="openbot-button openbot-button-primary"
              onClick={() => navigate.toPluginPanel("openbot", { subPath: "bots/new" })}
            >
              New Bot
            </button>
          }
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {listed.map((bot) => (
            <li key={bot.id} className="openbot-card flex items-start gap-2 p-2 transition-colors hover:bg-foreground/5">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-start gap-3 rounded-md p-2 text-left"
                onClick={() => navigate.toPluginPanel("openbot", { subPath: `bots/${encodeURIComponent(bot.id)}` })}
              >
                <BotOrb
                  name={bot.name}
                  seed={bot.avatar || bot.id}
                  size={36}
                  state={waiting.has(bot.id) ? "waiting" : "idle"}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{bot.name}</span>
                    {bot.pinned ? (
                      <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">Pinned</span>
                    ) : null}
                    {bot.archived ? (
                      <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">Archived</span>
                    ) : null}
                    {bot.isChief ? (
                      <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">Chief of Staff</span>
                    ) : null}
                  </span>
                  {bot.role && bot.role !== "Chief of Staff" ? (
                    <span className="mt-1 block text-sm muted">{bot.role}</span>
                  ) : null}
                </span>
              </button>
              <BotPinButton bot={bot} />
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function BotAgentCard({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const sdk = useSdk();
  const snapshot = useBotModeSnapshot();
  const acpAgents = useAcpAgents();
  const [agentProviderId, setAgentProviderId] = useState(bot.agentProviderId ?? "");
  const [agentModel, setAgentModel] = useState(bot.agentModel ?? "");
  const [models, setModels] = useState<Array<{ value: string; label: string }>>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAgentProviderId(bot.agentProviderId ?? "");
    setAgentModel(bot.agentModel ?? "");
  }, [bot.agentProviderId, bot.agentModel]);

  const agents = acpAgents.data ?? [];
  const missing = agentProviderId && !agents.some((agent) => agent.id === agentProviderId);
  const effectiveProviderId =
    agentProviderId ||
    agents.find((agent) => agent.enabled && agent.available)?.id ||
    agents.find((agent) => agent.enabled)?.id ||
    "";

  useEffect(() => {
    let cancelled = false;
    setModels([]);
    setModelsError(null);
    if (!effectiveProviderId) return;
    setLoadingModels(true);
    void sdk.providers
      .models({ providerId: effectiveProviderId })
      .then((result) => {
        if (cancelled) return;
        if (result.modelLoadError) {
          setModelsError(`Couldn’t load models: ${result.modelLoadError.code}`);
          return;
        }
        setModels(
          result.models.map((row) => ({
            value: row.model,
            label: `${row.displayName}${row.isDefault ? " (default)" : ""}`,
          })),
        );
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setModelsError(errorText(cause, "Couldn’t load models."));
      })
      .finally(() => {
        if (!cancelled) setLoadingModels(false);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveProviderId, sdk]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await rpc.call("bots.update", {
        botId: bot.id,
        agentProviderId: agentProviderId || null,
        agentModel: agentModel || null,
      });
      toast.success("Agent saved");
      await snapshot.refetch();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save the agent."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t save the agent." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="openbot-card flex flex-col gap-3 p-5">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">ACP agent</span>
        <select
          className="openbot-input"
          value={agentProviderId}
          onChange={(event) => {
            setAgentProviderId(event.target.value);
            setAgentModel("");
          }}
        >
          <option value="">Default (first enabled ACP agent)</option>
          {missing ? <option value={agentProviderId}>{agentProviderId} (not connected)</option> : null}
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id} disabled={!agent.enabled || !agent.available}>
              {agent.displayName}
              {agent.enabled ? "" : " (disabled)"}
            </option>
          ))}
        </select>
        <span className="text-xs muted">
          {acpAgents.error && acpAgents.data === undefined
            ? errorText(acpAgents.error, "Couldn’t load ACP agents.")
            : "Bots run only on ACP agents connected to bb."}
        </span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Model</span>
        <select
          className="openbot-input"
          value={agentModel}
          disabled={!effectiveProviderId || loadingModels}
          onChange={(event) => setAgentModel(event.target.value)}
        >
          <option value="">Agent default{loadingModels ? " (loading…)" : ""}</option>
          {agentModel && !models.some((model) => model.value === agentModel) ? (
            <option value={agentModel}>{agentModel} (saved)</option>
          ) : null}
          {models.map((model) => (
            <option key={model.value} value={model.value}>
              {model.label}
            </option>
          ))}
        </select>
        {modelsError ? <span className="text-xs text-destructive">{modelsError}</span> : null}
      </label>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end">
        <button type="button" className="openbot-button openbot-button-secondary" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save agent"}
        </button>
      </div>
    </section>
  );
}

function BotSetupDialog({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const [name, setName] = useState(bot.name);
  const [role, setRole] = useState(bot.role);
  const [avatar, setAvatar] = useState(bot.avatar ?? "");
  const [instructions, setInstructions] = useState(bot.instructions);
  const [memory, setMemory] = useState(bot.memory);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(bot.name);
    setRole(bot.role);
    setAvatar(bot.avatar ?? "");
    setInstructions(bot.instructions);
    setMemory(bot.memory);
    setError(null);
  }, [open, bot]);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the Bot a name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rpc.call("bots.update", {
        botId: bot.id,
        name: trimmed,
        role: role.trim(),
        avatar: avatar.trim() || null,
        instructions,
        memory,
      });
      toast.success("Bot saved");
      await snapshot.refetch();
      onOpenChange(false);
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save the Bot."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t save the Bot." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit setup</DialogTitle>
          <DialogDescription>Name, role, instructions and working memory for this Bot.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Name</span>
            <input
              className="openbot-input"
              aria-label="Bot name"
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Role</span>
            <input
              className="openbot-input"
              aria-label="Bot role"
              maxLength={120}
              value={role}
              onChange={(event) => setRole(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Avatar seed</span>
            <input
              className="openbot-input"
              aria-label="Avatar seed"
              maxLength={200}
              value={avatar}
              onChange={(event) => setAvatar(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Instructions</span>
            <textarea
              className="openbot-textarea"
              aria-label="Instructions"
              rows={6}
              maxLength={16000}
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Working memory</span>
            <textarea
              className="openbot-textarea"
              aria-label="Working memory"
              rows={4}
              maxLength={16000}
              value={memory}
              onChange={(event) => setMemory(event.target.value)}
            />
          </label>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <button type="button" className="openbot-button openbot-button-secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BotConversationsCard({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [data, setData] = useState<{
    mainThreadId: string | null;
    conversations: Array<{ threadId: string; isMain: boolean; busy: boolean; title: string | null; archived: boolean }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const snapshot = useBotModeSnapshot();
  const [moving, setMoving] = useState<{ threadId: string; title: string } | null>(null);
  const [moveTarget, setMoveTarget] = useState("");
  const [moveBusy, setMoveBusy] = useState(false);
  const moveTargets = useOrderedBots(snapshot.data).filter((entry) => entry.id !== bot.id);

  const move = async () => {
    if (!moving || !moveTarget) return;
    setMoveBusy(true);
    try {
      await rpc.call("threads.move", { threadId: moving.threadId, botId: moveTarget });
      toast.success("Conversation moved");
      setMoving(null);
      setMoveTarget("");
      setAttempt((value) => value + 1);
    } catch (cause) {
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t move that conversation." });
    } finally {
      setMoveBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void rpc
      .call("bots.conversations", { botId: bot.id })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorText(cause, "Couldn’t load conversations."));
      });
    return () => {
      cancelled = true;
    };
  }, [bot.id, rpc, attempt]);

  return (
    <section className="openbot-card flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Conversations</h3>
        <div className="flex gap-2">
          <button
            type="button"
            className="openbot-button openbot-button-secondary openbot-button-sm"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Refresh
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-primary openbot-button-sm"
            onClick={() => navigate.toPluginPanel("openbot", { subPath: `new/${encodeURIComponent(bot.id)}` })}
          >
            New conversation
          </button>
        </div>
      </div>
      {error ? (
        <ErrorAlert message={error} onRetry={() => setAttempt((value) => value + 1)} />
      ) : !data ? (
        <LoadingBlock label="Loading conversations…" />
      ) : data.conversations.length === 0 ? (
        <p className="text-sm muted">No conversations yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.conversations.map((conversation) => (
            <li key={conversation.threadId} className="flex items-center justify-between gap-2 rounded-md border border-border p-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {conversation.title?.trim() || "Untitled conversation"}
                </p>
                <p className="mt-0.5 flex flex-wrap gap-2 text-xs muted">
                  {conversation.isMain ? <span>Main</span> : null}
                  {conversation.busy ? <span>Busy</span> : null}
                  {conversation.archived ? <span>Archived</span> : null}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className="openbot-button openbot-button-ghost openbot-button-sm"
                  aria-label={`Move conversation ${conversation.title?.trim() || conversation.threadId}`}
                  onClick={() =>
                    setMoving({
                      threadId: conversation.threadId,
                      title: conversation.title?.trim() || "Untitled conversation",
                    })
                  }
                >
                  Move
                </button>
                <button
                  type="button"
                  className="openbot-button openbot-button-secondary openbot-button-sm"
                  aria-label={`Open conversation ${conversation.title?.trim() || conversation.threadId}`}
                  onClick={() => navigate.toThread(conversation.threadId)}
                >
                  Open
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={moving !== null} onOpenChange={(open) => !open && setMoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move conversation</DialogTitle>
            <DialogDescription>
              Pick the Bot that should own “{moving?.title}”. Its messages and history come with it; routines belong
              to the Bot and stay where they are.
            </DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Bot</span>
            <select className="openbot-input" value={moveTarget} onChange={(event) => setMoveTarget(event.target.value)}>
              <option value="">Choose a Bot</option>
              {moveTargets.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
          <DialogFooter>
            <button
              type="button"
              className="openbot-button openbot-button-ghost"
              onClick={() => setMoving(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="openbot-button openbot-button-primary"
              disabled={!moveTarget || moveBusy}
              onClick={() => void move()}
            >
              {moveBusy ? "Moving…" : "Move conversation"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function BotAppsCard({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [apps, setApps] = useState<App[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void rpc
      .call("apps.list", {})
      .then((rows) => {
        if (!cancelled) setApps(rows);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorText(cause, "Couldn’t load apps."));
      });
    return () => {
      cancelled = true;
    };
  }, [rpc, attempt]);

  const toggle = async (app: App, enabled: boolean) => {
    const next = enabled
      ? [...new Set([...app.botIds, bot.id])]
      : app.botIds.filter((id) => id !== bot.id);
    setBusyId(app.id);
    try {
      const updated = await rpc.call("apps.update", { appId: app.id, botIds: next });
      setApps((current) => current?.map((entry) => (entry.id === app.id ? updated : entry)) ?? null);
      toast.success(enabled ? "App turned on for this Bot" : "App turned off for this Bot");
    } catch (cause) {
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t update the app." });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="openbot-card flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Apps</h3>
        <button
          type="button"
          className="openbot-button openbot-button-secondary openbot-button-sm"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: "apps" })}
        >
          Open apps
        </button>
      </div>
      <p className="text-sm muted">Apps turned on here give this Bot their tools in its sessions.</p>
      {error ? (
        <ErrorAlert message={error} onRetry={() => setAttempt((value) => value + 1)} />
      ) : !apps ? (
        <LoadingBlock label="Loading apps…" />
      ) : apps.length === 0 ? (
        <p className="text-sm muted">No apps yet. Add one on the Apps page first.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {apps.map((app) => {
            const checked = app.botIds.includes(bot.id);
            return (
              <li key={app.id} className="flex items-start justify-between gap-2 rounded-md border border-border p-2">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    aria-label={`Use ${app.title} with ${bot.name}`}
                    checked={checked}
                    disabled={busyId === app.id}
                    onChange={(event) => void toggle(app, event.target.checked)}
                  />
                  <span>
                    <span className="font-medium">{app.title}</span>
                    {app.status === "needs-attention" ? (
                      <span className="block text-xs text-destructive">{app.lastError || "Needs attention"}</span>
                    ) : app.status === "not-connected" ? (
                      <span className="block text-xs muted">Off for every Bot</span>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function BotSettingsTab({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const navigate = useBbNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const run = async (key: string, action: () => Promise<void>, fallback: string) => {
    setBusy(key);
    try {
      await action();
      await snapshot.refetch();
    } catch (cause) {
      experimental_showErrorToast({ error: cause, fallbackMessage: fallback });
    } finally {
      setBusy(null);
    }
  };

  const duplicate = () =>
    run(
      "duplicate",
      async () => {
        const copy = await rpc.call("bots.duplicate", { botId: bot.id });
        toast.success("Bot duplicated");
        navigate.toPluginPanel("openbot", { subPath: `bots/${encodeURIComponent(copy.id)}` });
      },
      "Couldn’t duplicate the Bot.",
    );

  const setArchived = (archived: boolean) =>
    run(
      "archive",
      async () => {
        await rpc.call("bots.update", { botId: bot.id, archived });
        toast.success(archived ? "Bot archived" : "Bot restored");
      },
      "Couldn’t update the Bot.",
    );

  const remove = () =>
    run(
      "delete",
      async () => {
        await rpc.call("bots.remove", { botId: bot.id });
        toast.success("Bot deleted");
        setDeleteOpen(false);
        navigate.toPluginPanel("openbot", { subPath: "bots" });
      },
      "Couldn’t delete the Bot.",
    );

  return (
    <div className="flex flex-col gap-4">
      <section className="openbot-card flex flex-col gap-3 p-5">
        <h3 className="text-sm font-medium">Profile</h3>
        <p className="text-sm muted">Name, role, avatar, instructions and working memory.</p>
        <div className="flex flex-wrap gap-2">
          <BotPinButton bot={bot} />
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            disabled={busy !== null}
            onClick={() => void duplicate()}
          >
            {busy === "duplicate" ? "Duplicating…" : "Duplicate Bot"}
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            disabled={busy !== null}
            onClick={() => void setArchived(!bot.archived)}
          >
            {busy === "archive" ? "Saving…" : bot.archived ? "Restore Bot" : "Archive Bot"}
          </button>
        </div>
      </section>
      <section className="openbot-card flex flex-col gap-3 p-5">
        <h3 className="text-sm font-medium">Delete</h3>
        {bot.isChief ? (
          <p className="text-sm muted">
            The Chief of Staff can’t be deleted. Make another Bot Chief of Staff first.
          </p>
        ) : (
          <>
            <p className="text-sm muted">Deleting removes the Bot. Its conversations stay in bb but are no longer bound.</p>
            <div>
              <button
                type="button"
                className="openbot-button openbot-button-danger"
                disabled={busy !== null}
                onClick={() => setDeleteOpen(true)}
              >
                Delete Bot
              </button>
            </div>
          </>
        )}
      </section>
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {bot.name}?</DialogTitle>
            <DialogDescription>
              This removes the Bot and unbinds its conversations. The conversations themselves are kept in bb.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" className="openbot-button openbot-button-secondary" onClick={() => setDeleteOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="openbot-button openbot-button-danger"
              disabled={busy !== null}
              onClick={() => void remove()}
            >
              {busy === "delete" ? "Deleting…" : "Delete Bot"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const BOT_DETAIL_TABS: Array<{ id: string; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "conversations", label: "Conversations" },
  { id: "routines", label: "Routines" },
  { id: "proactivity", label: "Proactivity" },
  { id: "memory", label: "Memory" },
  { id: "skills", label: "Skills" },
  { id: "apps", label: "Apps" },
  { id: "approvals", label: "Approvals" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" },
];

function BotDetailPage({ botId }: { botId: string }) {
  const snapshot = useBotModeSnapshot();
  const navigate = useBbNavigate();
  const [tab, setTab] = useState("overview");
  const [editOpen, setEditOpen] = useState(false);
  if (botId === "new") return <NewBotPage />;

  const bot = botById(snapshot.data?.bots ?? [], botId);
  useEffect(() => {
    setTab("overview");
  }, [botId]);

  if (snapshot.isPending && snapshot.data === undefined) {
    return (
      <PageShell title="Bot">
        <LoadingBlock label="Loading Bot…" />
      </PageShell>
    );
  }

  if (!bot) {
    return (
      <PageShell title="Bot not found" subtitle="This Bot is no longer available.">
        <button
          type="button"
          className="openbot-button openbot-button-secondary self-start"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: "bots" })}
        >
          Back to Bots
        </button>
      </PageShell>
    );
  }

  const proactivity = snapshot.data?.proactivity[bot.id] ?? { enabled: true, focuses: [] };

  return (
    <PageShell
      title={bot.name}
      subtitle={bot.role || "No role set."}
      actions={
        <>
          <button
            type="button"
            className="openbot-button openbot-button-primary"
            onClick={() => navigate.toPluginPanel("openbot", { subPath: `new/${encodeURIComponent(bot.id)}` })}
          >
            New conversation
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            onClick={() => navigate.toPluginPanel("openbot", { subPath: "bots" })}
          >
            Back to Bots
          </button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <BotOrb name={bot.name} seed={bot.avatar || bot.id} size={40} />
        {bot.pinned ? <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">Pinned</span> : null}
        {bot.archived ? (
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">Archived</span>
        ) : null}
        {bot.isChief ? (
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">Chief of Staff</span>
        ) : null}
      </div>
      <div role="tablist" aria-label="Bot sections" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {BOT_DETAIL_TABS.map((entry) => (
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
      {tab === "overview" ? (
        <>
          <section className="openbot-card flex flex-col gap-3 p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm">
                <p className="font-medium">Instructions</p>
                <p className="mt-1 whitespace-pre-wrap muted">{bot.instructions || "No instructions yet."}</p>
              </div>
              <button
                type="button"
                className="openbot-button openbot-button-secondary openbot-button-sm shrink-0"
                onClick={() => setEditOpen(true)}
              >
                Edit setup
              </button>
            </div>
          </section>
          <BotAgentCard bot={bot} />
        </>
      ) : null}
      {tab === "conversations" ? <BotConversationsCard bot={bot} /> : null}
      {tab === "routines" ? <BotRoutinesCard bot={bot} /> : null}
      {tab === "proactivity" ? <ProactivityEditor key={`${bot.id}:${JSON.stringify(proactivity)}`} bot={bot} initial={proactivity} /> : null}
      {tab === "memory" ? (
        <>
          <section className="openbot-card flex flex-col gap-3 p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm">
                <p className="font-medium">Working memory</p>
                <p className="mt-1 whitespace-pre-wrap muted">{bot.memory || "No working memory yet."}</p>
              </div>
              <button
                type="button"
                className="openbot-button openbot-button-secondary openbot-button-sm shrink-0"
                onClick={() => setEditOpen(true)}
              >
                Edit setup
              </button>
            </div>
          </section>
          <MemorySourcesCard bot={bot} />
        </>
      ) : null}
      {tab === "skills" ? <BotSkillsCard bot={bot} /> : null}
      {tab === "apps" ? <BotAppsCard bot={bot} /> : null}
      {tab === "approvals" ? <BotApprovalsCard bot={bot} /> : null}
      {tab === "activity" ? <BotActivityCard bot={bot} /> : null}
      {tab === "settings" ? <BotSettingsTab bot={bot} /> : null}
      <BotSetupDialog bot={bot} open={editOpen} onOpenChange={setEditOpen} />
    </PageShell>
  );
}

function NewBotPage() {
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const acpAgents = useAcpAgents();
  const navigate = useBbNavigate();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [avatar, setAvatar] = useState("");
  const [instructions, setInstructions] = useState("");
  const [memory, setMemory] = useState("");
  const [agentProviderId, setAgentProviderId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the Bot a name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const bot = await rpc.call("bots.create", {
        name: trimmed,
        role: role.trim(),
        avatar: avatar.trim() || null,
        instructions,
        memory,
        agentProviderId: agentProviderId || null,
      });
      toast.success("Bot created");
      void snapshot.refetch();
      navigate.toPluginPanel("openbot", { subPath: `bots/${encodeURIComponent(bot.id)}` });
    } catch (cause) {
      setError(errorText(cause, "Couldn’t create the Bot."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t create the Bot." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageShell title="New Bot" subtitle="A Bot keeps its own instructions, memory, and conversations.">
      <div className="openbot-card flex flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <BotOrb name={name || "New Bot"} seed={avatar.trim() || name.trim() || "new-bot"} size={48} />
        </div>
        <label className="flex flex-col gap-1" htmlFor={nameId}>
          <span className="text-sm font-medium">Name</span>
          <input id={nameId} className="openbot-input" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Role</span>
          <input className="openbot-input" value={role} onChange={(event) => setRole(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Avatar seed</span>
          <input className="openbot-input" value={avatar} onChange={(event) => setAvatar(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Instructions</span>
          <textarea
            className="openbot-textarea"
            rows={5}
            maxLength={16000}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Working memory</span>
          <textarea
            className="openbot-textarea"
            rows={3}
            maxLength={16000}
            value={memory}
            onChange={(event) => setMemory(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">ACP agent</span>
          <select
            className="openbot-input"
            value={agentProviderId}
            onChange={(event) => setAgentProviderId(event.target.value)}
          >
            <option value="">Default (first enabled ACP agent)</option>
            {(acpAgents.data ?? []).map((agent) => (
              <option key={agent.id} value={agent.id} disabled={!agent.enabled || !agent.available}>
                {agent.displayName}
                {agent.enabled ? "" : " (disabled)"}
              </option>
            ))}
          </select>
          <span className="text-xs muted">
            {acpAgents.error && acpAgents.data === undefined
              ? errorText(acpAgents.error, "Couldn’t load ACP agents.")
              : "Bots run only on ACP agents connected to bb."}
          </span>
        </label>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="openbot-button openbot-button-ghost"
            onClick={() => navigate.toPluginPanel("openbot", { subPath: "bots" })}
          >
            Cancel
          </button>
          <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void create()}>
            {saving ? "Creating…" : "Create Bot"}
          </button>
        </div>
      </div>
    </PageShell>
  );
}

function RoutedPage({ section, segments }: { section: SectionId; segments: string[] }) {
  if (segments[0]?.toLowerCase() === "new") {
    return <NewConversationPage botId={segments[1] ?? null} />;
  }
  switch (section) {
    case "chats":
      return <ChatsPage />;
    case "chief-of-staff":
      return <ChiefOfStaffPage />;
    case "bots":
      return segments[0]?.toLowerCase() === "bots" && segments[1] ? (
        <BotDetailPage botId={segments[1]} />
      ) : (
        <BotsPage />
      );
    case "routines":
      return <RoutinesPage />;
    case "memory":
      return <MemoryPage />;
    case "skills":
      return <SkillsPage />;
    case "artifacts":
      return <ArtifactsPage />;
    case "apps":
      return <AppsPage />;
  }
}

export function OpenBotNavPanel({ subPath }: PluginNavPanelProps) {
  const segments = useMemo(
    () =>
      subPath
        .split("/")
        .filter(Boolean)
        .map((part) => {
          try {
            return decodeURIComponent(part);
          } catch {
            return part;
          }
        }),
    [subPath],
  );
  const decoded = segments.join("/");
  const section = sectionForSubPath(decoded);
  useEffect(() => {
    setOpenBotSection(section);
    const onPopState = () => setOpenBotSection(sectionFromLocation(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, [section]);

  useEffect(() => {
    return () => {
      setOpenBotSection(null);
    };
  }, []);

  return (
    <div data-bot-mode-root data-bb-plugin="bot-mode" data-bb-plugin-root className="flex h-full min-h-0 flex-1 flex-col">
      <RoutedPage section={section} segments={segments} />
    </div>
  );
}

export function BotModeSettingsSection() {
  const snapshot = useBotModeSnapshot();
  const bots = useOrderedBots(snapshot.data);

  return (
    <div data-openbot-page data-bot-mode-root data-bb-plugin="bot-mode" data-bb-plugin-root className="flex flex-col gap-6 bg-background text-foreground">
      <div>
        <h2 className="page-title !text-xl">Bot Mode</h2>
        <p className="page-subtitle">Proactivity, the Chief of Staff brief, and what each Bot watches.</p>
      </div>
      {snapshot.error && snapshot.data === undefined ? (
        <ErrorAlert
          message={errorText(snapshot.error, "Couldn’t load Bot Mode settings.")}
          onRetry={() => void snapshot.refetch()}
        />
      ) : snapshot.isPending && snapshot.data === undefined ? (
        <LoadingBlock label="Loading Bot Mode settings…" />
      ) : snapshot.data ? (
        <>
          <SettingsForm settings={snapshot.data.settings} />
          <AcpAgentsSettings />
          <SidebarSettings />
          <section className="flex flex-col gap-3">
            <h3 className="section-label">Bot proactivity</h3>
            {bots.length === 0 ? (
              <div className="openbot-card p-4 text-sm muted">No Bots yet.</div>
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
    </div>
  );
}

