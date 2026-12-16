import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { experimental_showErrorToast, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast, Toaster } from "sonner";
import type { Bot, Proactivity, ProactivityFocus } from "../contract";
import {
  errorText,
  useBoundThreads,
  useBotModeRpc,
  useBotModeSnapshot,
  useNeedsYouOpen,
  useOrderedBots,
} from "../hooks/useBotModeData";
import { BotOrb } from "./bot-orb";
import {
  IconChevronDown,
  IconChevronRight,
  IconMessagePlus,
  IconPlus,
  IconSearch,
  IconSettings,
  IconX,
} from "./icons";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { SectionPanel } from "./section-panel";

const EMPTY_PROACTIVITY: Proactivity = { enabled: true, focuses: [] };

export function FocusesEditor({
  focuses,
  onChange,
}: {
  focuses: ProactivityFocus[];
  onChange: (focuses: ProactivityFocus[]) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {focuses.map((focus, index) => (
        <div key={index} className="openbot-card flex flex-col gap-2 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Focus {index + 1}</span>
            <button
              type="button"
              className="page-icon-button"
              aria-label={`Remove focus ${index + 1}`}
              onClick={() => onChange(focuses.filter((_, i) => i !== index))}
            >
              <IconX aria-hidden="true" size={16} />
            </button>
          </div>
          <input
            className="openbot-input"
            aria-label={`Watch for focus ${index + 1}`}
            placeholder="Watch"
            value={focus.watch}
            onChange={(event) =>
              onChange(focuses.map((item, i) => (i === index ? { ...item, watch: event.target.value } : item)))
            }
          />
          <input
            className="openbot-input"
            aria-label={`Look for in focus ${index + 1}`}
            placeholder="Look for"
            value={focus.lookFor}
            onChange={(event) =>
              onChange(focuses.map((item, i) => (i === index ? { ...item, lookFor: event.target.value } : item)))
            }
          />
        </div>
      ))}
      <button
        type="button"
        className="openbot-button openbot-button-secondary self-start"
        onClick={() => onChange([...focuses, { watch: "", lookFor: "" }])}
      >
        <IconPlus aria-hidden="true" size={16} />
        Add focus
      </button>
    </div>
  );
}

function BotSettingsDialog({
  bot,
  proactivity,
  onClose,
}: {
  bot: Bot;
  proactivity: Proactivity;
  onClose: () => void;
}) {
  const rpc = useBotModeRpc();
  const [name, setName] = useState(bot.name);
  const [role, setRole] = useState(bot.role);
  const [avatar, setAvatar] = useState(bot.avatar ?? "");
  const [instructions, setInstructions] = useState(bot.instructions);
  const [enabled, setEnabled] = useState(proactivity.enabled);
  const [focuses, setFocuses] = useState<ProactivityFocus[]>(proactivity.focuses);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the Bot a name.");
      return;
    }
    const cleanedFocuses = focuses
      .map((focus) => ({ watch: focus.watch.trim(), lookFor: focus.lookFor.trim() }))
      .filter((focus) => focus.watch || focus.lookFor);
    if (cleanedFocuses.some((focus) => !focus.watch || !focus.lookFor)) {
      setError("Every focus needs both what to watch and what to look for.");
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
      });
      await rpc.call("proactivity.set", { botId: bot.id, enabled, focuses: cleanedFocuses });
      toast.success("Bot saved");
      onClose();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save the Bot."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t save the Bot." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-labelledby={titleId} aria-describedby={descriptionId} className="sm:max-w-lg">
        <div data-bot-mode-root data-bb-plugin="bot-mode" className="flex max-h-[80vh] flex-col gap-4 overflow-y-auto p-1 text-sm text-foreground">
          <DialogHeader>
            <DialogTitle id={titleId}>Bot settings</DialogTitle>
            <DialogDescription id={descriptionId}>
              Change how this Bot looks, what it does, and what it watches.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3">
            <BotOrb name={name || bot.name} seed={avatar.trim() || bot.id} size={48} />
            <span className="text-xs text-muted-foreground">Its color comes from the avatar seed.</span>
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Name</span>
            <input className="openbot-input" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Role</span>
            <input className="openbot-input" value={role} onChange={(event) => setRole(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Avatar seed</span>
            <input className="openbot-input" value={avatar} placeholder={bot.id} onChange={(event) => setAvatar(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Instructions</span>
            <textarea className="openbot-textarea" rows={4} value={instructions} onChange={(event) => setInstructions(event.target.value)} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            <span className="font-medium">Proactivity</span>
          </label>
          <div className="flex flex-col gap-2">
            <span className="font-medium">Focuses</span>
            <FocusesEditor focuses={focuses} onChange={setFocuses} />
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <button type="button" className="openbot-button openbot-button-ghost" onClick={onClose}>Cancel</button>
            <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save"}
            </button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NewBotDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const rpc = useBotModeRpc();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [avatar, setAvatar] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the Bot a name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rpc.call("bots.create", {
        name: trimmed,
        role: role.trim(),
        avatar: avatar.trim() || null,
      });
      toast.success("Bot created");
      onCreated();
      onClose();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t create the Bot."));
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t create the Bot." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-labelledby={titleId} aria-describedby={descriptionId} className="sm:max-w-md">
        <div data-bot-mode-root data-bb-plugin="bot-mode" className="flex flex-col gap-4 text-sm text-foreground">
          <DialogHeader>
            <DialogTitle id={titleId}>New Bot</DialogTitle>
            <DialogDescription id={descriptionId}>
              A Bot keeps its own instructions, memory, and conversations.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3">
            <BotOrb name={name || "New Bot"} seed={avatar.trim() || name.trim() || "new-bot"} size={48} />
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Name</span>
            <input className="openbot-input" autoFocus value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Role</span>
            <input className="openbot-input" value={role} onChange={(event) => setRole(event.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Avatar seed</span>
            <input className="openbot-input" value={avatar} onChange={(event) => setAvatar(event.target.value)} />
          </label>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <button type="button" className="openbot-button openbot-button-ghost" onClick={onClose}>Cancel</button>
            <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void create()}>
              {saving ? "Creating…" : "Create Bot"}
            </button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type SearchConversation = {
  threadId: string;
  bot: Bot;
  title: string;
};

function BotsPanelConversations({ conversations }: { conversations: SearchConversation[] }) {
  const navigate = useBbNavigate();
  if (conversations.length === 0) return null;
  return (
    <section aria-label="Conversations" className="mt-3 flex flex-col gap-px">
      <h3 className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Conversations
      </h3>
      <ul className="flex flex-col gap-px">
        {conversations.map((conversation) => (
          <li key={conversation.threadId}>
            <button
              type="button"
              className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition-colors hover:bg-foreground/5"
              onClick={() => navigate.toThread(conversation.threadId)}
            >
              <BotOrb name={conversation.bot.name} seed={conversation.bot.avatar || conversation.bot.id} size={20} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{conversation.title}</span>
                <span className="truncate text-[11px] text-muted-foreground">{conversation.bot.name}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BotsPanel({
  hidden,
  onNavigate,
  dataPanel,
}: {
  hidden?: boolean;
  onNavigate: () => void;
  dataPanel: string;
}) {
  const navigate = useBbNavigate();
  const snapshot = useBotModeSnapshot();
  const needsYou = useNeedsYouOpen();
  const bots = useOrderedBots(snapshot.data);
  const bindings = snapshot.data?.bindings ?? [];
  const threadIds = useMemo(() => bindings.map((binding) => binding.threadId), [bindings]);
  const threads = useBoundThreads(threadIds);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [settingsBotId, setSettingsBotId] = useState<string | null>(null);
  const [newBotOpen, setNewBotOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (!search.trim()) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => setSearching(false), 150);
    return () => window.clearTimeout(timer);
  }, [search]);

  const waitingByBot = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of needsYou.data ?? []) {
      if (item.botId && !map.has(item.botId)) map.set(item.botId, item.title);
    }
    return map;
  }, [needsYou.data]);

  const threadByBot = useMemo(() => {
    const map = new Map<string, SearchConversation[]>();
    for (const binding of bindings) {
      const bot = bots.find((candidate) => candidate.id === binding.botId);
      if (!bot) continue;
      const thread = threads.threads[binding.threadId];
      const list = map.get(bot.id) ?? [];
      list.push({
        threadId: binding.threadId,
        bot,
        title: thread?.title ?? (threads.isLoading ? "Loading conversation…" : "New conversation"),
      });
      map.set(bot.id, list);
    }
    return map;
  }, [bindings, bots, threads.threads, threads.isLoading]);

  const trimmedSearch = search.trim().toLowerCase();
  const matchingBots = useMemo(
    () =>
      trimmedSearch
        ? bots.filter(
            (bot) =>
              bot.name.toLowerCase().includes(trimmedSearch) ||
              bot.role.toLowerCase().includes(trimmedSearch),
          )
        : bots,
    [bots, trimmedSearch],
  );
  const matchingConversations = useMemo<SearchConversation[]>(() => {
    if (!trimmedSearch) return [];
    const all = [...threadByBot.values()].flat();
    return all.filter(
      (conversation) =>
        conversation.title.toLowerCase().includes(trimmedSearch) ||
        conversation.bot.name.toLowerCase().includes(trimmedSearch),
    );
  }, [threadByBot, trimmedSearch]);

  const noBotsLine = useMemo(() => {
    if (!trimmedSearch || matchingBots.length > 0) return null;
    if (searching) return null;
    return matchingConversations.length > 0
      ? `No Bots match “${search.trim()}”.`
      : `No Bots or conversations match “${search.trim()}”.`;
  }, [matchingBots.length, matchingConversations.length, search, searching, trimmedSearch]);

  const settingsBot = settingsBotId ? bots.find((bot) => bot.id === settingsBotId) ?? null : null;
  const settingsProactivity = settingsBot
    ? snapshot.data?.proactivity[settingsBot.id] ?? EMPTY_PROACTIVITY
    : EMPTY_PROACTIVITY;

  const toggleExpanded = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const newConversation = (bot: Bot) => {
    try {
      onNavigate();
      navigate.toPluginPanel("openbot", { subPath: `new/${encodeURIComponent(bot.id)}` });
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: "Couldn’t open a new conversation." });
    }
  };

  const loading = snapshot.isPending && bots.length === 0;
  const loadError = snapshot.error;

  return (
    <>
      <SectionPanel
        dataPanel={dataPanel}
        hidden={hidden}
        title="Bots"
        actions={
          <>
            <button
              type="button"
              className="panel-icon-button"
              aria-label="Search Bots"
              aria-pressed={searchOpen}
              onClick={() => setSearchOpen((open) => !open)}
            >
              <IconSearch aria-hidden="true" size={18} />
            </button>
            <button
              type="button"
              className="panel-icon-button"
              aria-label="New Bot"
              onClick={() => setNewBotOpen(true)}
            >
              <IconPlus aria-hidden="true" size={18} />
            </button>
          </>
        }
      >
        <div className="scroll-fade-b flex min-h-0 flex-1 flex-col overflow-y-auto">
          {searchOpen || search ? (
            <div className="px-2 pt-1">
              <div className="relative flex items-center">
                <span className="pointer-events-none absolute left-2.5 flex text-muted-foreground">
                  <IconSearch aria-hidden="true" size={16} />
                </span>
                <input
                  ref={searchRef}
                  className="search-input pl-8"
                  aria-label="Search Bots"
                  placeholder="Search…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            </div>
          ) : null}

          {loadError && bots.length === 0 ? (
            <div role="alert" className="mx-2 mt-3 rounded-lg border border-border p-3 text-sm">
              <p>{errorText(loadError, "Couldn’t load Bots.")}</p>
              <button
                type="button"
                className="openbot-button openbot-button-secondary mt-2 w-full"
                onClick={() => void snapshot.refetch()}
              >
                Retry
              </button>
            </div>
          ) : null}

          {loading ? (
            <ul className="mt-2 flex flex-col gap-px" aria-label="Loading Bots">
              {[0, 1, 2].map((index) => (
                <li key={index} className="flex h-9 animate-pulse items-center gap-2.5 px-2.5">
                  <span className="size-6 rounded-full bg-foreground/10" />
                  <span className="h-3 w-1/2 rounded bg-foreground/10" />
                </li>
              ))}
            </ul>
          ) : null}

          {!loading && bots.length === 0 && !trimmedSearch && !loadError ? (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
              <p className="text-sm text-muted-foreground">No Bots yet.</p>
              <button type="button" className="openbot-button openbot-button-primary" onClick={() => setNewBotOpen(true)}>
                New Bot
              </button>
            </div>
          ) : null}

          {!loading && matchingBots.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-px pb-2" aria-label="Bots">
              {matchingBots.map((bot) => {
                const waiting = waitingByBot.get(bot.id);
                const open = expanded.has(bot.id) || Boolean(trimmedSearch);
                const conversations = threadByBot.get(bot.id) ?? [];
                return (
                  <li key={bot.id} className="flex flex-col">
                    <div
                      className="group/bot-row relative flex h-9 items-center gap-0.5 rounded-lg pr-2.5 transition-colors hover:bg-foreground/5"
                      data-slot="bot-row"
                    >
                      <button
                        type="button"
                        aria-expanded={open}
                        className="bot-row-button flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg pl-2.5 text-left text-sm focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                        onClick={() => toggleExpanded(bot.id)}
                      >
                        {conversations.length > 0 ? (
                          open ? (
                            <IconChevronDown aria-hidden="true" size={14} className="shrink-0 text-muted-foreground" />
                          ) : (
                            <IconChevronRight aria-hidden="true" size={14} className="shrink-0 text-muted-foreground" />
                          )
                        ) : null}
                        <BotOrb
                          name={bot.name}
                          seed={bot.avatar || bot.id}
                          size={24}
                          state={waiting ? "waiting" : "idle"}
                        />
                        <span className={`min-w-0 flex-1 truncate ${waiting ? "font-semibold" : ""}`} title={waiting}>
                          {bot.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="panel-icon-button size-7 opacity-0 transition-opacity group-hover/bot-row:opacity-100 focus-visible:opacity-100"
                        aria-label={`New conversation with ${bot.name}`}
                        onClick={() => newConversation(bot)}
                      >
                        <IconMessagePlus aria-hidden="true" size={15} />
                      </button>
                      <button
                        type="button"
                        className="panel-icon-button size-7 opacity-0 transition-opacity group-hover/bot-row:opacity-100 focus-visible:opacity-100"
                        aria-label={`${bot.name} settings`}
                        onClick={() => setSettingsBotId(bot.id)}
                      >
                        <IconSettings aria-hidden="true" size={15} />
                      </button>
                    </div>
                    {open && conversations.length > 0 ? (
                      <ul className="ml-6 flex flex-col gap-px border-l border-border pl-2">
                        {conversations.map((conversation) => (
                          <li key={conversation.threadId}>
                            <button
                              type="button"
                              className="flex h-8 w-full items-center rounded-lg px-2 text-left text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
                              onClick={() => {
                                onNavigate();
                                navigate.toThread(conversation.threadId);
                              }}
                            >
                              <span className="truncate">{conversation.title}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}

          {noBotsLine ? <p className="px-2.5 py-4 text-sm text-muted-foreground">{noBotsLine}</p> : null}

          {trimmedSearch && searching ? (
            <p role="status" className="px-2.5 py-4 text-xs text-muted-foreground">Searching…</p>
          ) : null}

          {trimmedSearch ? <BotsPanelConversations conversations={matchingConversations} /> : null}
        </div>
      </SectionPanel>
      {settingsBot ? (
        <BotSettingsDialog
          key={settingsBot.id}
          bot={settingsBot}
          proactivity={settingsProactivity}
          onClose={() => setSettingsBotId(null)}
        />
      ) : null}
      {newBotOpen ? (
        <NewBotDialog
          onClose={() => setNewBotOpen(false)}
          onCreated={() => void snapshot.refetch()}
        />
      ) : null}
      <Toaster position="bottom-right" />
    </>
  );
}
