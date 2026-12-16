import { useCallback, useEffect, useState } from "react";
import {
  experimental_showErrorToast,
  useBbNavigate,
  useRealtime,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  Bot,
  MemoryItem,
  MemoryProject,
  MemorySource,
  MemoryStatus,
} from "../../contract";
import { BOT_MODE_CHANGED_CHANNEL } from "../../lib/realtime";
import { errorText, useBotModeRpc, useBotModeSnapshot, useOrderedBots } from "../../hooks/useBotModeData";
import { IconBrain, IconPencil, IconPlus, IconRefresh, IconSearch } from "../icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { EmptyState, ErrorAlert, LoadingBlock, PageShell } from "./page-shell";

const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 250;

function showError(cause: unknown, fallback: string) {
  experimental_showErrorToast({ error: cause, fallbackMessage: fallback });
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function memoryStatusText(memory: MemoryItem, botName: string | undefined): string {
  if (!memory.enabled) return "Turned off";
  if (memory.formedBy === "bot") return botName ? `Formed by ${botName}` : "Formed by a Bot";
  if (memory.formedBy === "import") {
    return memory.sourceApp ? `Imported from ${memory.sourceApp}` : "Imported";
  }
  return "Reviewed";
}

function useMemoryList(enabled: boolean) {
  const rpc = useBotModeRpc();
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [token, setToken] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const reload = useCallback(() => setToken((value) => value + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setIsPending(true);
    setError(null);
    rpc
      .call("memory.list", { query: query || undefined, page: 1, pageSize: PAGE_SIZE })
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
        setPage(result.page);
        setHasMore(result.hasMore);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (!cancelled) setIsPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, query, token, rpc]);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, reload);

  const loadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const next = await rpc.call("memory.list", {
        query: query || undefined,
        page: page + 1,
        pageSize: PAGE_SIZE,
      });
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...next.items.filter((item) => !seen.has(item.id))];
      });
      setTotal(next.total);
      setPage(next.page);
      setHasMore(next.hasMore);
    } catch (cause) {
      showError(cause, "Couldn’t load more memories.");
    } finally {
      setIsLoadingMore(false);
    }
  }, [hasMore, isLoadingMore, page, query, rpc]);

  return {
    searchInput,
    setSearchInput,
    query,
    items,
    total,
    hasMore,
    isPending,
    isLoadingMore,
    error,
    reload,
    loadMore,
  };
}

function AddFactDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const rpc = useBotModeRpc();
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setContent("");
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    const trimmed = content.trim();
    if (!trimmed) {
      setError("Write the fact you want your Bots to remember.");
      return;
    }
    if (trimmed.length > 6000) {
      setError("A fact is limited to 6000 characters.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rpc.call("memory.create", { content: trimmed, scope: "shared", botId: null });
      toast.success("Added. All your Bots will know it.");
      onOpenChange(false);
      onSaved();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save the fact."));
      showError(cause, "Couldn’t save the fact.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add fact</DialogTitle>
          <DialogDescription>All your Bots will know it.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <textarea
            className="openbot-textarea"
            rows={5}
            maxLength={6000}
            aria-label="Fact"
            placeholder="Prefers short meetings in the morning."
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-primary"
            disabled={saving}
            onClick={() => void submit()}
          >
            {saving ? "Saving…" : "Add fact"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportDialog({
  open,
  onOpenChange,
  prompt,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prompt: string;
  onImported: () => void;
}) {
  const rpc = useBotModeRpc();
  const [text, setText] = useState("");
  const [sourceApp, setSourceApp] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);

  useEffect(() => {
    if (open) {
      setText("");
      setSourceApp("");
      setError(null);
      setShowPrompt(false);
    }
  }, [open]);

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError("Paste the memories list to bring over.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await rpc.call("memory.import", {
        text: trimmed,
        sourceApp: sourceApp.trim() || undefined,
        botId: null,
      });
      const skipped = result.skipped > 0 ? `, ${result.skipped} skipped` : "";
      toast.success(`Brought over ${result.imported.length} ${result.imported.length === 1 ? "memory" : "memories"}${skipped}.`);
      onOpenChange(false);
      onImported();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t bring memories over."));
      showError(cause, "Couldn’t bring memories over.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bring memories over</DialogTitle>
          <DialogDescription>
            Paste a list of facts from another assistant, one per line. They become confirmed memories every Bot can use.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Where they came from</span>
            <input
              className="openbot-input"
              maxLength={80}
              placeholder="Claude, ChatGPT, …"
              value={sourceApp}
              onChange={(event) => setSourceApp(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Memories</span>
            <textarea
              className="openbot-textarea"
              rows={8}
              maxLength={200000}
              placeholder={"One fact per line.\nPrefers morning meetings.\nWorking on the Kindle news digest."}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              className="openbot-button openbot-button-ghost self-start"
              onClick={() => setShowPrompt((value) => !value)}
            >
              {showPrompt ? "Hide prompt for another assistant" : "Get a prompt for another assistant"}
            </button>
            {showPrompt ? (
              <textarea className="openbot-textarea" rows={4} readOnly aria-label="Prompt for another assistant" value={prompt} />
            ) : null}
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-primary"
            disabled={saving}
            onClick={() => void submit()}
          >
            {saving ? "Bringing over…" : "Bring over"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MemoryRow({
  memory,
  botName,
  onChanged,
}: {
  memory: MemoryItem;
  botName: string | undefined;
  onChanged: () => void;
}) {
  const rpc = useBotModeRpc();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(memory.content);

  useEffect(() => {
    setDraft(memory.content);
  }, [memory.content]);

  const run = async (message: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      toast.success(message);
      onChanged();
    } catch (cause) {
      showError(cause, "Couldn’t update memory.");
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (trimmed === memory.content) {
      setEditing(false);
      return;
    }
    await run("Memory updated", () => rpc.call("memory.update", { id: memory.id, content: trimmed }));
    setEditing(false);
  };

  const statusText = memoryStatusText(memory, botName);
  const needsReview = memory.reviewState === "unreviewed";
  const scopeText = memory.scope === "shared" ? "Every Bot" : botName ? `Only ${botName}` : "One Bot only";

  return (
    <article className="openbot-card flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <IconBrain aria-hidden="true" size={18} />
          {editing ? (
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <textarea
                className="openbot-textarea"
                rows={4}
                maxLength={6000}
                aria-label="Edit memory"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="openbot-button openbot-button-primary"
                  disabled={busy || !draft.trim()}
                  onClick={() => void saveEdit()}
                >
                  {busy ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  className="openbot-button openbot-button-secondary"
                  disabled={busy}
                  onClick={() => {
                    setDraft(memory.content);
                    setEditing(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <p className="whitespace-pre-wrap text-sm">{memory.content}</p>
          )}
        </div>
        {!editing ? (
          <button
            type="button"
            className="page-icon-button"
            aria-label="Edit memory"
            title="Edit memory"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            <IconPencil aria-hidden="true" size={16} />
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs muted">
          {needsReview ? (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              Needs review
            </span>
          ) : null}
          <span>{statusText}</span>
          <span aria-hidden="true">·</span>
          <span>{scopeText}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {needsReview ? (
            <>
              <button
                type="button"
                className="openbot-button openbot-button-primary"
                disabled={busy}
                onClick={() =>
                  void run("Memory confirmed", () =>
                    rpc.call("memory.update", { id: memory.id, reviewState: "confirmed" }),
                  )
                }
              >
                Confirm
              </button>
              <button
                type="button"
                className="openbot-button openbot-button-secondary"
                disabled={busy}
                onClick={() =>
                  void run("Memory turned down", () => rpc.call("memory.delete", { id: memory.id }))
                }
              >
                Turn down
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="switch"
                aria-checked={memory.enabled}
                aria-label={memory.enabled ? "Turn off memory" : "Turn on memory"}
                className="openbot-button openbot-button-secondary"
                disabled={busy}
                onClick={() =>
                  void run(memory.enabled ? "Memory turned off" : "Memory turned on", () =>
                    rpc.call("memory.update", { id: memory.id, enabled: !memory.enabled }),
                  )
                }
              >
                {memory.enabled ? "Turn off" : "Turn on"}
              </button>
              <button
                type="button"
                className="openbot-button openbot-button-danger"
                disabled={busy}
                onClick={() =>
                  void run("Memory forgotten", () => rpc.call("memory.delete", { id: memory.id }))
                }
              >
                Forget
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

export function MemoryPage() {
  const snapshot = useBotModeSnapshot();
  const bots = useOrderedBots(snapshot.data);
  const rpc = useBotModeRpc();
  const [status, setStatus] = useState<MemoryStatus | undefined>(undefined);
  const [statusError, setStatusError] = useState<Error | null>(null);
  const [statusToken, setStatusToken] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setStatusError(null);
    rpc
      .call("memory.status", null)
      .then((result) => {
        if (!cancelled) setStatus(result);
      })
      .catch((cause) => {
        if (!cancelled) {
          setStatus(undefined);
          setStatusError(cause instanceof Error ? cause : new Error(String(cause)));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rpc, statusToken]);

  const available = status?.available === true;
  const list = useMemoryList(available);
  const botNameById = new Map(bots.map((bot) => [bot.id, bot.name]));

  if (statusError) {
    return (
      <PageShell title="Memory" subtitle="What your Bots remember about you.">
        <ErrorAlert
          message={errorText(statusError, "Couldn’t reach Basic Memory on this machine.")}
          onRetry={() => setStatusToken((value) => value + 1)}
        />
      </PageShell>
    );
  }

  if (status === undefined) {
    return (
      <PageShell title="Memory" subtitle="What your Bots remember about you.">
        <LoadingBlock label="Checking Basic Memory…" />
      </PageShell>
    );
  }

  if (!status.available) {
    return (
      <PageShell title="Memory" subtitle="What your Bots remember about you.">
        <ErrorAlert
          message={status.error || "Basic Memory is not available on this machine."}
          onRetry={() => setStatusToken((value) => value + 1)}
        />
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Memory"
      subtitle="What your Bots remember about you. Facts you add reach every Bot; facts a Bot notices wait for your review."
      actions={
        <>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            onClick={() => setImportOpen(true)}
          >
            Bring memories over
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-primary"
            onClick={() => setAddOpen(true)}
          >
            <IconPlus aria-hidden="true" size={16} />
            Add fact
          </button>
        </>
      }
    >
      <section className="openbot-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="relative min-w-[220px] flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 muted">
            <IconSearch aria-hidden="true" size={16} />
          </span>
          <input
            className="openbot-input pl-9"
            style={{ paddingLeft: "2.25rem" }}
            maxLength={200}
            aria-label="Search memory"
            placeholder="Search memory"
            value={list.searchInput}
            onChange={(event) => list.setSearchInput(event.target.value)}
          />
        </div>
        <span className="text-xs muted">
          {list.total} {list.total === 1 ? "memory" : "memories"}
        </span>
        <button
          type="button"
          className="page-icon-button"
          aria-label="Refresh memory"
          title="Refresh memory"
          onClick={list.reload}
        >
          <IconRefresh aria-hidden="true" size={16} />
        </button>
      </section>

      {list.error ? (
        <ErrorAlert message={errorText(list.error, "Couldn’t load memory.")} onRetry={list.reload} />
      ) : list.isPending && list.items.length === 0 ? (
        <LoadingBlock label="Loading memory…" />
      ) : list.items.length === 0 ? (
        <EmptyState
          title={list.query ? "No memories match" : "No memories yet"}
          description={
            list.query
              ? "Try different words or clear the search."
              : "Add a fact, or let a Bot notice one while you work. Facts you add reach every Bot; a Bot's own observations wait for your confirmation."
          }
        />
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {list.items.map((memory) => (
              <MemoryRow
                key={memory.id}
                memory={memory}
                botName={memory.botId ? botNameById.get(memory.botId) : undefined}
                onChanged={list.reload}
              />
            ))}
          </div>
          {list.hasMore ? (
            <button
              type="button"
              className="openbot-button openbot-button-secondary self-center"
              disabled={list.isLoadingMore}
              onClick={() => void list.loadMore()}
            >
              {list.isLoadingMore ? "Loading…" : "Load more"}
            </button>
          ) : null}
        </>
      )}

      <AddFactDialog open={addOpen} onOpenChange={setAddOpen} onSaved={list.reload} />
      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        prompt={status.prompt}
        onImported={list.reload}
      />
    </PageShell>
  );
}

function sourceSyncText(source: MemorySource): string {
  if (!source.enabled) return "Paused — it reads nothing new until you turn it back on.";
  if (source.syncStatus === "error") return "The last sync failed. Try Sync now.";
  if (source.lastSyncAt) {
    return `Synced ${formatWhen(source.lastSyncAt)} · ${source.imported} ${source.imported === 1 ? "note" : "notes"} read`;
  }
  return "Waiting to read for the first time.";
}

/** Per-Bot memory sources: which Basic Memory projects this Bot reads facts from. */
export function MemorySourcesCard({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [sources, setSources] = useState<MemorySource[] | undefined>(undefined);
  const [projects, setProjects] = useState<MemoryProject[]>([]);
  const [status, setStatus] = useState<MemoryStatus | undefined>(undefined);
  const [selectedProject, setSelectedProject] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [token, setToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void (async () => {
      try {
        const statusResult = await rpc.call("memory.status", null);
        if (cancelled) return;
        setStatus(statusResult);
        if (!statusResult.available) {
          setSources([]);
          setProjects([]);
          return;
        }
        const [sourceResult, projectResult] = await Promise.all([
          rpc.call("memory.sources.list", { botId: bot.id }),
          rpc.call("memory.projects", null),
        ]);
        if (cancelled) return;
        setSources(sourceResult.sources);
        setProjects(projectResult.projects);
      } catch (cause) {
        if (!cancelled) setError(errorText(cause, "Couldn’t load memory sources."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bot.id, rpc, token]);

  const reload = useCallback(() => setToken((value) => value + 1), []);
  useRealtime(BOT_MODE_CHANGED_CHANNEL, reload);

  const existingProjects = new Set((sources ?? []).map((source) => source.project));
  const projectOptions = projects.filter(
    (project) => project.name !== status?.project && !existingProjects.has(project.name),
  );
  const effectiveProject = projectOptions.some((project) => project.name === selectedProject)
    ? selectedProject
    : projectOptions[0]?.name ?? "";

  const addSource = async () => {
    if (!effectiveProject) return;
    setBusy("add");
    setError(null);
    try {
      await rpc.call("memory.sources.add", { botId: bot.id, project: effectiveProject });
      toast.success("Source added");
      setSelectedProject("");
      reload();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t add the source."));
      showError(cause, "Couldn’t add the source.");
    } finally {
      setBusy(null);
    }
  };

  const runSource = async (
    key: string,
    message: string,
    fn: () => Promise<unknown>,
  ) => {
    setBusy(key);
    try {
      await fn();
      toast.success(message);
      reload();
    } catch (cause) {
      showError(cause, "Couldn’t update the source.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="openbot-card flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="section-label">Memory sources</h2>
          <p className="text-sm muted">Choose which Basic Memory projects this Bot keeps records from. It refreshes every 15 minutes.</p>
        </div>
        <button
          type="button"
          className="openbot-button openbot-button-secondary"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: "memory" })}
        >
          Open Memory
        </button>
      </div>
      <p className="text-xs muted">What your Bots remember about you is on the Memory page.</p>
      {status && !status.available ? (
        <ErrorAlert message={status.error || "Basic Memory is not available on this machine."} onRetry={reload} />
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {sources === undefined ? (
        error ? null : <LoadingBlock label="Loading memory sources…" />
      ) : sources.length === 0 ? (
        <p className="text-sm muted">This Bot reads no sources yet. Add a Basic Memory project below.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {sources.map((source) => {
            const syncKey = `sync:${source.id}`;
            const toggleKey = `toggle:${source.id}`;
            const removeKey = `remove:${source.id}`;
            return (
              <div
                key={source.id}
                className="flex flex-col gap-2 rounded-lg border p-3"
                style={{ borderColor: "var(--border)" }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{source.title}</p>
                    <p className="text-xs muted">Basic Memory project: {source.project}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="openbot-button openbot-button-secondary"
                      disabled={busy !== null || !source.enabled}
                      onClick={() =>
                        void runSource(syncKey, "Source synced", () =>
                          rpc.call("memory.sources.sync", { id: source.id }),
                        )
                      }
                    >
                      {busy === syncKey ? "Syncing…" : "Sync now"}
                    </button>
                    <button
                      type="button"
                      className="openbot-button openbot-button-secondary"
                      disabled={busy !== null}
                      onClick={() =>
                        void runSource(
                          toggleKey,
                          source.enabled ? "Source paused" : "Source resumed",
                          () =>
                            rpc.call("memory.sources.setEnabled", {
                              id: source.id,
                              enabled: !source.enabled,
                            }),
                        )
                      }
                    >
                      {source.enabled ? "Pause" : "Resume"}
                    </button>
                    <button
                      type="button"
                      className="openbot-button openbot-button-danger"
                      disabled={busy !== null}
                      onClick={() =>
                        void runSource(removeKey, "Source removed", () =>
                          rpc.call("memory.sources.remove", { id: source.id }),
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <p className={`text-xs ${source.syncStatus === "error" ? "text-destructive" : "muted"}`}>
                  {sourceSyncText(source)}
                </p>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`memory-source-project-${bot.id}`} className="sr-only">
          Basic Memory project
        </label>
        <select
          id={`memory-source-project-${bot.id}`}
          className="openbot-input"
          style={{ width: "auto", minWidth: 200 }}
          value={effectiveProject}
          disabled={projectOptions.length === 0 || busy !== null}
          onChange={(event) => setSelectedProject(event.target.value)}
        >
          {projectOptions.length === 0 ? (
            <option value="">No other Basic Memory projects</option>
          ) : (
            projectOptions.map((project) => (
              <option key={project.name} value={project.name}>
                {project.name}
              </option>
            ))
          )}
        </select>
        <button
          type="button"
          className="openbot-button openbot-button-primary"
          disabled={!effectiveProject || busy !== null}
          onClick={() => void addSource()}
        >
          {busy === "add" ? "Adding…" : "Add source"}
        </button>
      </div>
    </section>
  );
}
