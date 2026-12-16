import { useCallback, useEffect, useState } from "react";
import { experimental_showErrorToast, useRealtime } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { App } from "../../contract";
import { BOT_MODE_CHANGED_CHANNEL } from "../../lib/realtime";
import { errorText, useBotModeRpc } from "../../hooks/useBotModeData";
import { IconPencil, IconPlus, IconPlug, IconRefresh, IconSearch, IconTrash } from "../icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { EmptyState, ErrorAlert, LoadingBlock, PageShell } from "./page-shell";

const SEARCH_DEBOUNCE_MS = 250;

function showError(cause: unknown, fallback: string) {
  experimental_showErrorToast({ error: cause, fallbackMessage: fallback });
}

function formatWhen(epoch: number | null | undefined): string {
  if (!epoch) return "";
  const date = new Date(epoch);
  if (Number.isNaN(date.getTime())) return String(epoch);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const STATUS_LABELS: Record<App["status"], string> = {
  connected: "Connected",
  "not-connected": "Off",
  "needs-attention": "Needs attention",
};

function parseHeadersText(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(":");
    if (separator <= 0) throw new Error(`Header “${trimmed}” needs a colon, like “Authorization: Bearer …”.`);
    const name = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9-]+$/.test(name)) {
      throw new Error(`Header name “${name}” may contain only letters, numbers and dashes.`);
    }
    if (!value) throw new Error(`Header “${name}” needs a value.`);
    headers[name] = value;
  }
  return headers;
}

function statusTone(status: App["status"]): string {
  if (status === "connected") return "border-emerald-500/40 text-emerald-600 dark:text-emerald-400";
  if (status === "needs-attention") return "border-destructive/40 text-destructive";
  return "muted";
}

function AppFormDialog({
  open,
  onOpenChange,
  app,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  app: App | null;
  onSaved: (app: App) => void;
}) {
  const rpc = useBotModeRpc();
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [removeHeaders, setRemoveHeaders] = useState(false);
  const [summary, setSummary] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(app?.title ?? "");
    setUrl(app?.url ?? "");
    setHeadersText("");
    setRemoveHeaders(false);
    setSummary(app?.summary ?? "");
  }, [open, app]);

  const submit = async () => {
    const nextTitle = title.trim();
    const nextUrl = url.trim();
    if (!nextTitle) {
      toast.error("Give the app a name.");
      return;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(nextUrl);
    } catch {
      toast.error("Enter the app’s HTTP address, like https://example.com/mcp.");
      return;
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      toast.error("The address must start with http:// or https://.");
      return;
    }
    let headers: Record<string, string> | null | undefined;
    try {
      if (headersText.trim()) headers = parseHeadersText(headersText);
      else if (app && removeHeaders) headers = null;
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Check the headers.");
      return;
    }

    setSaving(true);
    try {
      let saved: App;
      if (app) {
        saved = (await rpc.call("apps.update", {
          appId: app.id,
          title: nextTitle,
          url: nextUrl,
          ...(headers !== undefined ? { headers } : {}),
        })) as App;
      } else {
        saved = (await rpc.call("apps.create", {
          title: nextTitle,
          url: nextUrl,
          ...(headers ? { headers } : {}),
          ...(summary.trim() ? { summary: summary.trim() } : {}),
        })) as App;
      }
      if (saved.status === "needs-attention") {
        toast.error(`Saved “${saved.title}”, but its server could not be reached.`);
      } else {
        toast.success(app ? `Updated “${saved.title}”.` : `Added “${saved.title}”.`);
      }
      onOpenChange(false);
      onSaved(saved);
    } catch (cause) {
      showError(cause, app ? "Couldn’t update the app." : "Couldn’t add the app.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{app ? "Edit app" : "Add an app"}</DialogTitle>
          <DialogDescription>
            An app is an HTTP MCP server. Bots you assign it to get its tools in their sessions.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Name</span>
            <input
              className="openbot-input"
              aria-label="App name"
              maxLength={120}
              placeholder="Team docs"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Server address</span>
            <input
              className="openbot-input"
              aria-label="Server address"
              maxLength={2000}
              placeholder="https://example.com/mcp"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          {app ? null : (
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">What it’s for (optional)</span>
              <input
                className="openbot-input"
                aria-label="What it’s for"
                maxLength={2000}
                placeholder="Search internal documentation"
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
              />
            </label>
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Request headers (optional)</span>
            <textarea
              className="openbot-textarea min-h-[90px] font-mono text-xs"
              aria-label="Request headers"
              placeholder={
                app?.hasCredential
                  ? "Leave blank to keep the saved headers. Enter Name: value lines to replace them."
                  : "Authorization: Bearer …"
              }
              value={headersText}
              onChange={(event) => {
                setHeadersText(event.target.value);
                if (event.target.value.trim()) setRemoveHeaders(false);
              }}
            />
            <span className="text-xs muted">One header per line, as Name: value. Saved values are never shown again.</span>
          </label>
          {app?.hasCredential ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={removeHeaders}
                onChange={(event) => {
                  setRemoveHeaders(event.target.checked);
                  if (event.target.checked) setHeadersText("");
                }}
              />
              Remove the saved headers
            </label>
          ) : null}
        </div>
        <DialogFooter>
          <button type="button" className="openbot-button openbot-button-secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-primary"
            disabled={saving}
            onClick={() => void submit()}
          >
            {saving ? "Saving…" : app ? "Save changes" : "Add app"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveAppDialog({
  app,
  onClose,
  onRemoved,
}: {
  app: App | null;
  onClose: () => void;
  onRemoved: (app: App) => void;
}) {
  const rpc = useBotModeRpc();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!app) return;
    setBusy(true);
    try {
      await rpc.call("apps.delete", { appId: app.id });
      toast.success(`Removed “${app.title}”.`);
      onRemoved(app);
      onClose();
    } catch (cause) {
      showError(cause, "Couldn’t remove the app.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={Boolean(app)} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove “{app?.title ?? "this app"}”?</DialogTitle>
          <DialogDescription>
            Bots stop getting its tools in new sessions. Saved conversations keep their history.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button type="button" className="openbot-button openbot-button-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-danger"
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy ? "Removing…" : "Remove"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AppCard({
  app,
  busy,
  onRefresh,
  onToggle,
  onEdit,
  onRemove,
}: {
  app: App;
  busy: boolean;
  onRefresh: (app: App) => void;
  onToggle: (app: App) => void;
  onEdit: (app: App) => void;
  onRemove: (app: App) => void;
}) {
  const refreshLabel = app.status === "needs-attention" ? "Reconnect" : "Refresh";
  const visibleTools = app.tools.slice(0, 8);
  return (
    <article className="openbot-card flex flex-col gap-3 p-4" aria-label={app.title}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground/5">
            <IconPlug aria-hidden="true" size={16} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{app.title}</h2>
            <p className="truncate text-xs muted">{app.vendor || app.url}</p>
          </div>
        </div>
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${statusTone(app.status)}`}>
          {STATUS_LABELS[app.status]}
        </span>
      </div>
      {app.summary ? <p className="text-sm muted">{app.summary}</p> : null}
      <p className="text-xs muted">
        {app.tools.length === 1 ? "1 tool" : `${app.tools.length} tools`}
        {app.botIds && app.botIds.length > 0
          ? ` · ${app.botIds.length === 1 ? "1 Bot" : `${app.botIds.length} Bots`}`
          : " · no Bots"}
        {app.hasCredential ? " · headers saved" : ""}
        {app.toolsRefreshedAt ? ` · checked ${formatWhen(app.toolsRefreshedAt)}` : ""}
      </p>
      {visibleTools.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={`${app.title} tools`}>
          {visibleTools.map((tool) => (
            <li key={tool.ref} className="rounded-md border border-border px-2 py-0.5 text-xs" title={tool.description}>
              <span className="font-mono">{tool.name}</span>
              {tool.destructive ? <span className="ml-1 text-destructive">destructive</span> : null}
            </li>
          ))}
          {app.tools.length > visibleTools.length ? (
            <li className="px-1 text-xs muted">+{app.tools.length - visibleTools.length} more</li>
          ) : null}
        </ul>
      ) : null}
      {app.skippedTools.length > 0 ? (
        <p className="text-xs muted">
          Skipped {app.skippedTools.length} tool{app.skippedTools.length === 1 ? "" : "s"} with names BB can’t use.
        </p>
      ) : null}
      {app.lastError ? <p className="text-sm text-destructive">{app.lastError}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="openbot-button openbot-button-secondary"
          aria-label={`${refreshLabel} ${app.title}`}
          disabled={busy}
          onClick={() => onRefresh(app)}
        >
          <IconRefresh aria-hidden="true" size={14} />
          {refreshLabel}
        </button>
        <button
          type="button"
          className="openbot-button openbot-button-secondary"
          aria-label={`${app.enabled ? "Turn off" : "Turn on"} ${app.title}`}
          disabled={busy}
          onClick={() => onToggle(app)}
        >
          {app.enabled ? "Turn off" : "Turn on"}
        </button>
        <button
          type="button"
          className="openbot-button openbot-button-ghost"
          aria-label={`Edit ${app.title}`}
          disabled={busy}
          onClick={() => onEdit(app)}
        >
          <IconPencil aria-hidden="true" size={14} />
          Edit
        </button>
        <button
          type="button"
          className="openbot-button openbot-button-ghost text-destructive"
          aria-label={`Remove ${app.title}`}
          disabled={busy}
          onClick={() => onRemove(app)}
        >
          <IconTrash aria-hidden="true" size={14} />
          Remove
        </button>
      </div>
    </article>
  );
}

export function AppsPage() {
  const rpc = useBotModeRpc();
  const [apps, setApps] = useState<App[]>([]);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<App | null>(null);
  const [removeTarget, setRemoveTarget] = useState<App | null>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => setQuery(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [search]);

  const load = useCallback(async () => {
    try {
      const result = (await rpc.call("apps.list", query ? { search: query } : {})) as App[];
      setApps(result);
      setError(null);
    } catch (cause) {
      setError(errorText(cause, "Couldn’t load apps."));
    } finally {
      setLoading(false);
    }
  }, [query, rpc]);

  useEffect(() => {
    void load();
  }, [load]);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, load);

  const runAction = async (app: App, action: () => Promise<App>, fallback: string) => {
    setBusyId(app.id);
    try {
      const next = await action();
      setApps((current) => current.map((entry) => (entry.id === next.id ? next : entry)));
      if (next.status === "needs-attention") toast.error(`“${next.title}” needs attention.`);
    } catch (cause) {
      showError(cause, fallback);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PageShell
      title="Apps"
      subtitle="The services your Bots can work with."
      actions={
        <button
          type="button"
          className="openbot-button openbot-button-primary"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <IconPlus aria-hidden="true" size={16} />
          Add app
        </button>
      }
    >
      <div className="flex items-center gap-2">
        <span className="relative flex-1">
          <IconSearch aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 muted" />
          <input
            className="openbot-input w-full pl-9"
            aria-label="Search apps"
            placeholder="Search apps"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </span>
      </div>
      {error ? <ErrorAlert message={error} onRetry={() => void load()} /> : null}
      {loading ? (
        <LoadingBlock label="Loading apps…" />
      ) : apps.length === 0 ? (
        <EmptyState
          title={query ? "No apps match that search" : "No apps yet"}
          description={
            query
              ? "Try a different name or address."
              : "Add an HTTP MCP server to give Bots the services you use. Bots receive an app’s tools in their sessions."
          }
          action={
            query ? undefined : (
              <button
                type="button"
                className="openbot-button openbot-button-primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <IconPlus aria-hidden="true" size={16} />
                Add app
              </button>
            )
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {apps.map((app) => (
            <AppCard
              key={app.id}
              app={app}
              busy={busyId === app.id}
              onRefresh={(entry) =>
                void runAction(entry, () => rpc.call("apps.refresh", { appId: entry.id }) as Promise<App>, "Couldn’t reach the app.")
              }
              onToggle={(entry) =>
                void runAction(
                  entry,
                  () =>
                    rpc.call("apps.update", { appId: entry.id, enabled: !entry.enabled }) as Promise<App>,
                  "Couldn’t change the app.",
                )
              }
              onEdit={(entry) => {
                setEditing(entry);
                setFormOpen(true);
              }}
              onRemove={setRemoveTarget}
            />
          ))}
        </div>
      )}
      <AppFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        app={editing}
        onSaved={() => void load()}
      />
      <RemoveAppDialog app={removeTarget} onClose={() => setRemoveTarget(null)} onRemoved={() => void load()} />
    </PageShell>
  );
}
