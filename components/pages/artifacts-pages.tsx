import { useCallback, useEffect, useMemo, useState } from "react";
import { experimental_showErrorToast, useRealtime } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  ArtifactComment,
  ArtifactDetail,
  ArtifactKind,
  ArtifactListView,
  ArtifactSummary,
  ArtifactVersionEntry,
  ArtifactWriteOutput,
} from "../../contract";
import { BOT_MODE_CHANGED_CHANNEL } from "../../lib/realtime";
import { errorText, useBotModeRpc } from "../../hooks/useBotModeData";
import { IconLayoutCollage, IconPencil, IconPlus, IconRefresh, IconSearch, IconTrash, IconX } from "../icons";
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
const PAGE_SIZE = 50;

const KINDS: ArtifactKind[] = ["document", "slides", "dashboard", "sheet", "diagram", "page"];
const KIND_LABELS: Record<ArtifactKind, string> = {
  document: "Document",
  slides: "Slides",
  dashboard: "Dashboard",
  sheet: "Sheet",
  diagram: "Diagram",
  page: "Page",
};
const VIEWS: Array<{ value: ArtifactListView; label: string }> = [
  { value: "all", label: "All" },
  { value: "mine", label: "Mine" },
  { value: "shared", label: "Shared" },
  { value: "pinned", label: "Pinned" },
];
const EXPORT_FORMATS: Record<ArtifactKind, Array<{ value: string; label: string }>> = {
  document: [
    { value: "markdown", label: "Markdown" },
    { value: "html", label: "HTML" },
  ],
  slides: [{ value: "html", label: "HTML" }],
  dashboard: [{ value: "html", label: "HTML" }],
  sheet: [
    { value: "csv", label: "CSV" },
    { value: "html", label: "HTML" },
  ],
  diagram: [
    { value: "svg", label: "SVG" },
    { value: "html", label: "HTML" },
  ],
  page: [{ value: "html", label: "HTML" }],
};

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

function starterContent(kind: ArtifactKind): string {
  switch (kind) {
    case "document":
      return "# Untitled\n\nStart writing…";
    case "diagram":
      return "graph TD\n  A[Start] --> B[End]";
    case "slides":
      return JSON.stringify({ slides: [{ layout: "title", blocks: [{ type: "text", text: "Untitled" }] }] }, null, 2);
    case "dashboard":
      return JSON.stringify(
        {
          datasets: { data: { columns: ["label", "value"], rows: [["A", 1], ["B", 2]] } },
          widgets: [{ id: "total", type: "metric", label: "Total", value: 3 }],
        },
        null,
        2,
      );
    case "sheet":
      return JSON.stringify({ sheets: [{ name: "Sheet 1", columns: ["item", "value"], rows: [["", 0]] }] }, null, 2);
    case "page":
      return JSON.stringify(
        {
          entry: "index.html",
          files: { "index.html": "<!doctype html>\n<html><body><h1>Untitled</h1></body></html>" },
        },
        null,
        2,
      );
  }
}

function contentToText(kind: ArtifactKind, content: Record<string, unknown>): string {
  if (kind === "document") return typeof content.markdown === "string" ? content.markdown : "";
  if (kind === "diagram") return typeof content.source === "string" ? content.source : "";
  if (kind === "page") {
    const files = content.files;
    const entry = typeof content.entry === "string" ? content.entry : "";
    if (files && typeof files === "object" && !Array.isArray(files)) {
      const text = (files as Record<string, unknown>)[entry];
      if (typeof text === "string") return text;
    }
  }
  return JSON.stringify(content, null, 2);
}

function parseContentText(kind: ArtifactKind, text: string, previous: Record<string, unknown>): Record<string, unknown> {
  if (kind === "document") return { markdown: text };
  if (kind === "diagram") {
    const format = text.trimStart().startsWith("<svg") ? "svg" : "mermaid";
    return { format, source: text };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Content must be valid JSON for this kind.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Content must be a JSON object for this kind.");
  }
  if (kind === "page") {
    const entry = typeof previous.entry === "string" ? previous.entry : "index.html";
    const files = previous.files;
    const packages = previous.packages;
    return {
      entry,
      files: { ...(files && typeof files === "object" && !Array.isArray(files) ? (files as Record<string, unknown>) : {}), [entry]: text },
      ...(packages ? { packages } : {}),
    };
  }
  return parsed as Record<string, unknown>;
}

function previewUrl(artifactId: string, version?: number): string {
  const query = new URLSearchParams({ id: artifactId });
  if (version !== undefined) query.set("version", String(version));
  return `/api/v1/plugins/bot-mode/http/artifacts/view?${query.toString()}`;
}

function kindTone(kind: ArtifactKind): string {
  switch (kind) {
    case "document":
      return "bg-blue-500/10 text-blue-600 dark:text-blue-400";
    case "slides":
      return "bg-orange-500/10 text-orange-600 dark:text-orange-400";
    case "dashboard":
      return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
    case "sheet":
      return "bg-lime-500/10 text-lime-700 dark:text-lime-400";
    case "diagram":
      return "bg-violet-500/10 text-violet-600 dark:text-violet-400";
    case "page":
      return "bg-rose-500/10 text-rose-600 dark:text-rose-400";
  }
}

function KindBadge({ kind }: { kind: ArtifactKind }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${kindTone(kind)}`}>
      {KIND_LABELS[kind]}
    </span>
  );
}

function CreateArtifactDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (artifactId: string) => void;
}) {
  const rpc = useBotModeRpc();
  const [kind, setKind] = useState<ArtifactKind>("document");
  const [title, setTitle] = useState("");
  const [text, setText] = useState(starterContent("document"));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind("document");
    setTitle("");
    setText(starterContent("document"));
  }, [open]);

  const chooseKind = (next: ArtifactKind) => {
    setKind(next);
    setText(starterContent(next));
  };

  const submit = async () => {
    if (!title.trim()) {
      toast.error("Give the artifact a title.");
      return;
    }
    setSaving(true);
    try {
      const content = parseContentText(kind, text, {});
      const result = (await rpc.call("artifacts.create", {
        title: title.trim(),
        kind,
        content,
      })) as ArtifactWriteOutput;
      toast.success(`Created “${result.artifact.title}”.`);
      onOpenChange(false);
      onCreated(result.artifact.id);
    } catch (cause) {
      showError(cause, "Couldn’t create the artifact.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New artifact</DialogTitle>
          <DialogDescription>
            Artifacts keep every saved version. Documents use Markdown, diagrams Mermaid or SVG, and pages a single HTML file.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Title</span>
            <input
              className="openbot-input"
              aria-label="Title"
              maxLength={200}
              placeholder="Launch plan"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Kind</span>
            <select
              className="openbot-input"
              aria-label="Kind"
              value={kind}
              onChange={(event) => chooseKind(event.target.value as ArtifactKind)}
            >
              {KINDS.map((value) => (
                <option key={value} value={value}>
                  {KIND_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{kind === "document" ? "Markdown" : kind === "diagram" ? "Diagram source" : kind === "page" ? "Entry file HTML" : "Content (JSON)"}</span>
            <textarea
              className="openbot-textarea min-h-[220px] font-mono text-xs"
              aria-label="Content"
              value={text}
              spellCheck={false}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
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
          <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void submit()}>
            {saving ? "Creating…" : "Create artifact"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditArtifactDialog({
  detail,
  open,
  onOpenChange,
  onSaved,
}: {
  detail: ArtifactDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const rpc = useBotModeRpc();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setText(contentToText(detail.artifact.kind, detail.version.content));
  }, [open, detail]);

  const submit = async () => {
    setSaving(true);
    try {
      const content = parseContentText(detail.artifact.kind, text, detail.version.content);
      const result = (await rpc.call("artifacts.rewrite", {
        artifactId: detail.artifact.id,
        ifVersion: detail.artifact.currentVersion,
        content,
      })) as ArtifactWriteOutput;
      toast.success(`Saved version ${result.version.version}.`);
      onOpenChange(false);
      onSaved();
    } catch (cause) {
      showError(cause, "Couldn’t save the artifact.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {detail.artifact.title}</DialogTitle>
          <DialogDescription>
            Saving writes a new version built on version {detail.artifact.currentVersion}; older versions stay in history.
          </DialogDescription>
        </DialogHeader>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{detail.artifact.kind === "page" ? "Entry file HTML" : detail.artifact.kind === "document" ? "Markdown" : detail.artifact.kind === "diagram" ? "Diagram source" : "Content (JSON)"}</span>
          <textarea
            className="openbot-textarea min-h-[320px] font-mono text-xs"
            aria-label="Artifact content"
            value={text}
            spellCheck={false}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <DialogFooter>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </button>
          <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void submit()}>
            {saving ? "Saving…" : "Save new version"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RenameArtifactDialog({
  artifact,
  open,
  onOpenChange,
  onRenamed,
}: {
  artifact: ArtifactSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed: () => void;
}) {
  const rpc = useBotModeRpc();
  const [title, setTitle] = useState(artifact.title);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setTitle(artifact.title);
  }, [open, artifact.title]);

  const submit = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      await rpc.call("artifacts.rename", { artifactId: artifact.id, title: title.trim() });
      onOpenChange(false);
      onRenamed();
    } catch (cause) {
      showError(cause, "Couldn’t rename the artifact.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename artifact</DialogTitle>
          <DialogDescription>Renaming does not create a new version.</DialogDescription>
        </DialogHeader>
        <input
          className="openbot-input"
          aria-label="New title"
          maxLength={200}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <DialogFooter>
          <button type="button" className="openbot-button openbot-button-secondary" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button type="button" className="openbot-button openbot-button-primary" disabled={saving} onClick={() => void submit()}>
            {saving ? "Saving…" : "Rename"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ArtifactDetailView({ artifactId, onBack }: { artifactId: string; onBack: () => void }) {
  const rpc = useBotModeRpc();
  const [detail, setDetail] = useState<ArtifactDetail | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState(0);
  const [tab, setTab] = useState<"preview" | "versions" | "comments" | "share">("preview");
  const [editOpen, setEditOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState("html");
  const [exported, setExported] = useState<{ name: string; url: string } | null>(null);
  const [commentBody, setCommentBody] = useState("");
  const [grantWho, setGrantWho] = useState("");
  const [grantRole, setGrantRole] = useState<"viewer" | "editor">("viewer");
  const [busy, setBusy] = useState(false);
  const reload = useCallback(() => setToken((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    rpc
      .call("artifacts.get", { artifactId })
      .then((result) => {
        if (cancelled) return;
        setDetail(result);
        setExportFormat(EXPORT_FORMATS[result.artifact.kind][0]!.value);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artifactId, rpc, token]);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, reload);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      showError(cause, fallback);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !detail) return <LoadingBlock label="Loading artifact…" />;
  if (error && !detail) {
    return (
      <div className="flex flex-col gap-3">
        <button type="button" className="openbot-button openbot-button-ghost self-start" onClick={onBack}>
          Back to artifacts
        </button>
        <ErrorAlert message={errorText(error, "Couldn’t load the artifact.")} onRetry={reload} />
      </div>
    );
  }
  if (!detail) return null;

  const summary = detail.artifact;
  const commentCount = detail.comments.length;
  const formats = EXPORT_FORMATS[summary.kind];

  const startExport = () =>
    run(async () => {
      const info = (await rpc.call("artifacts.export", {
        artifactId: summary.id,
        format: exportFormat as "markdown" | "html" | "csv" | "svg",
      })) as { name: string; url: string };
      setExported({ name: info.name, url: info.url });
    }, "Couldn’t export the artifact.");

  const togglePin = () =>
    run(async () => {
      await rpc.call("artifacts.pin", { artifactId: summary.id, pinned: !summary.pinned });
      reload();
    }, "Couldn’t change the pin.");

  const duplicate = () =>
    run(async () => {
      const copy = (await rpc.call("artifacts.duplicate", { artifactId: summary.id })) as ArtifactSummary;
      toast.success(`Created “${copy.title}”.`);
      onBack();
    }, "Couldn’t duplicate the artifact.");

  const remove = () =>
    run(async () => {
      await rpc.call("artifacts.delete", { artifactId: summary.id });
      toast.success(`Deleted “${summary.title}”.`);
      onBack();
    }, "Couldn’t delete the artifact.");

  const restore = (version: number) =>
    run(async () => {
      const result = (await rpc.call("artifacts.restore", {
        artifactId: summary.id,
        version,
        ifVersion: summary.currentVersion,
      })) as ArtifactWriteOutput;
      toast.success(`Restored version ${version} as version ${result.version.version}.`);
      reload();
    }, "Couldn’t restore the version.");

  const addComment = () => {
    if (!commentBody.trim()) return;
    void run(async () => {
      await rpc.call("artifacts.comments.add", { artifactId: summary.id, body: commentBody.trim() });
      setCommentBody("");
      reload();
    }, "Couldn’t add the comment.");
  };

  const toggleComment = (comment: ArtifactComment) =>
    run(async () => {
      await rpc.call("artifacts.comments.resolve", { commentId: comment.id, resolved: !comment.resolvedAt });
      reload();
    }, "Couldn’t update the comment.");

  const deleteComment = (comment: ArtifactComment) =>
    run(async () => {
      await rpc.call("artifacts.comments.delete", { commentId: comment.id });
      reload();
    }, "Couldn’t delete the comment.");

  const updateVisibility = (visibility: string) =>
    run(async () => {
      await rpc.call("artifacts.share", {
        artifactId: summary.id,
        visibility: visibility as "private" | "organization" | "public",
      });
      reload();
    }, "Couldn’t change visibility.");

  const addGrant = () => {
    if (!grantWho.trim()) return;
    void run(async () => {
      await rpc.call("artifacts.share", {
        artifactId: summary.id,
        add: [{ who: grantWho.trim(), role: grantRole }],
      });
      setGrantWho("");
      reload();
    }, "Couldn’t add the grant.");
  };

  const removeGrant = (who: string) =>
    run(async () => {
      await rpc.call("artifacts.share", { artifactId: summary.id, remove: [who] });
      reload();
    }, "Couldn’t remove the grant.");

  const versionEntries: ArtifactVersionEntry[] = detail.versions;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <button type="button" className="openbot-button openbot-button-ghost self-start px-2" onClick={onBack}>
            ← All artifacts
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold">{summary.title}</h2>
            <KindBadge kind={summary.kind} />
            {summary.pinned ? <span className="rounded-full bg-foreground/10 px-2 py-0.5 text-[11px] font-medium">Pinned</span> : null}
          </div>
          <p className="text-xs muted">
            Version {summary.currentVersion} of {summary.versionCount} · {summary.author.name} · updated {formatWhen(summary.updatedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="openbot-button openbot-button-secondary" disabled={busy} onClick={() => void togglePin()}>
            {summary.pinned ? "Unpin" : "Pin"}
          </button>
          <button type="button" className="openbot-button openbot-button-secondary" disabled={busy} onClick={() => setRenameOpen(true)}>
            <IconPencil aria-hidden="true" size={16} />
            Rename
          </button>
          <button type="button" className="openbot-button openbot-button-secondary" disabled={busy} onClick={() => void duplicate()}>
            Duplicate
          </button>
          <button type="button" className="openbot-button openbot-button-danger" disabled={busy} onClick={() => void remove()}>
            <IconTrash aria-hidden="true" size={16} />
            Delete
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg bg-foreground/5 p-1" role="tablist" aria-label="Artifact sections">
          {(
            [
              { id: "preview", label: "Preview" },
              { id: "versions", label: `Versions (${versionEntries.length})` },
              { id: "comments", label: `Comments (${commentCount})` },
              { id: "share", label: "Share" },
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={`rounded-md px-3 py-1.5 text-sm ${tab === entry.id ? "bg-background font-medium shadow-sm" : "muted hover:bg-foreground/5"}`}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" className="openbot-button openbot-button-primary" onClick={() => setEditOpen(true)}>
            <IconPencil aria-hidden="true" size={16} />
            Edit
          </button>
          <select
            className="openbot-input w-auto"
            aria-label="Export format"
            value={exportFormat}
            onChange={(event) => {
              setExportFormat(event.target.value);
              setExported(null);
            }}
          >
            {formats.map((format) => (
              <option key={format.value} value={format.value}>
                {format.label}
              </option>
            ))}
          </select>
          <button type="button" className="openbot-button openbot-button-secondary" disabled={busy} onClick={() => void startExport()}>
            Export
          </button>
          {exported ? (
            <a className="openbot-button openbot-button-secondary" href={exported.url} download={exported.name}>
              Download {exported.name}
            </a>
          ) : null}
        </div>
      </div>

      {error ? <ErrorAlert message={errorText(error, "Couldn’t refresh the artifact.")} onRetry={reload} /> : null}

      {tab === "preview" ? (
        <div className="openbot-card overflow-hidden p-0">
          <iframe
            title={`${summary.title} preview`}
            src={previewUrl(summary.id, detail.version.version)}
            sandbox=""
            className="h-[70vh] min-h-[420px] w-full border-0 bg-white"
          />
        </div>
      ) : null}

      {tab === "versions" ? (
        <div className="openbot-card flex flex-col gap-2 p-4">
          {versionEntries.map((entry) => (
            <div key={entry.version} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
              <div className="flex flex-col">
                <span className="text-sm font-medium">
                  Version {entry.version}
                  {entry.current ? " · current" : ""}
                  {entry.restoredFrom ? ` · restored from v${entry.restoredFrom}` : ""}
                </span>
                <span className="text-xs muted">
                  {entry.author.name} · {formatWhen(entry.createdAt)}
                  {entry.note ? ` · ${entry.note}` : ""}
                </span>
              </div>
              {!entry.current ? (
                <button
                  type="button"
                  className="openbot-button openbot-button-secondary"
                  disabled={busy}
                  onClick={() => void restore(entry.version)}
                >
                  Restore
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {tab === "comments" ? (
        <div className="flex flex-col gap-3">
          <div className="openbot-card flex flex-col gap-2 p-4">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Add a comment</span>
              <textarea
                className="openbot-textarea min-h-[70px]"
                aria-label="Comment"
                placeholder="What should change?"
                value={commentBody}
                onChange={(event) => setCommentBody(event.target.value)}
              />
            </label>
            <div className="flex justify-end">
              <button type="button" className="openbot-button openbot-button-primary" disabled={busy || !commentBody.trim()} onClick={addComment}>
                Add comment
              </button>
            </div>
          </div>
          {detail.comments.length === 0 ? (
            <p className="text-sm muted">No comments on this artifact yet.</p>
          ) : (
            detail.comments.map((comment) => (
              <div key={comment.id} className="openbot-card flex flex-col gap-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">
                    {comment.author.name}
                    {comment.version ? ` · version ${comment.version}` : ""}
                    {comment.resolvedAt ? " · resolved" : ""}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="openbot-button openbot-button-ghost"
                      disabled={busy}
                      onClick={() => void toggleComment(comment)}
                    >
                      {comment.resolvedAt ? "Reopen" : "Resolve"}
                    </button>
                    <button
                      type="button"
                      className="openbot-button openbot-button-ghost"
                      aria-label={`Delete comment from ${comment.author.name}`}
                      disabled={busy}
                      onClick={() => void deleteComment(comment)}
                    >
                      <IconX aria-hidden="true" size={16} />
                    </button>
                  </div>
                </div>
                {comment.quote ? <blockquote className="border-l-2 border-border pl-3 text-xs muted">{comment.quote}</blockquote> : null}
                <p className="whitespace-pre-wrap text-sm">{comment.body}</p>
                <span className="text-xs muted">{formatWhen(comment.createdAt)}</span>
              </div>
            ))
          )}
        </div>
      ) : null}

      {tab === "share" ? (
        <div className="flex flex-col gap-4">
          <div className="openbot-card flex flex-col gap-3 p-4">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Visibility</span>
              <select className="openbot-input" aria-label="Visibility" value={summary.visibility} onChange={(event) => void updateVisibility(event.target.value)}>
                <option value="private">Private — only you</option>
                <option value="organization">Organization — anyone on this machine</option>
                <option value="public">Public — read-only link, no sign-in</option>
              </select>
            </label>
            {summary.visibility === "public" ? (
              <a
                className="openbot-button openbot-button-secondary self-start"
                href={`/api/v1/plugins/bot-mode/http/artifacts/public?id=${encodeURIComponent(summary.id)}`}
                target="_blank"
                rel="noreferrer"
              >
                Open public view
              </a>
            ) : null}
          </div>
          <div className="openbot-card flex flex-col gap-3 p-4">
            <h3 className="text-sm font-semibold">People and teams</h3>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-1 flex-col gap-1 text-sm">
                <span className="font-medium">Who</span>
                <input
                  className="openbot-input"
                  aria-label="Grant who"
                  placeholder="Name, team or email"
                  value={grantWho}
                  onChange={(event) => setGrantWho(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Role</span>
                <select
                  className="openbot-input"
                  aria-label="Grant role"
                  value={grantRole}
                  onChange={(event) => setGrantRole(event.target.value as "viewer" | "editor")}
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                </select>
              </label>
              <button type="button" className="openbot-button openbot-button-primary" disabled={busy || !grantWho.trim()} onClick={addGrant}>
                <IconPlus aria-hidden="true" size={16} />
                Add
              </button>
            </div>
            {detail.grants.length === 0 ? (
              <p className="text-sm muted">No one else has explicit access.</p>
            ) : (
              detail.grants.map((grant) => (
                <div key={grant.who} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2">
                  <span className="text-sm">
                    {grant.who} · {grant.role}
                  </span>
                  <button
                    type="button"
                    className="openbot-button openbot-button-ghost"
                    aria-label={`Remove ${grant.who}`}
                    disabled={busy}
                    onClick={() => void removeGrant(grant.who)}
                  >
                    <IconX aria-hidden="true" size={16} />
                  </button>
                </div>
              ))
            )}
            <p className="text-xs muted">Sharing is local to this machine; grant records are kept so the artifact can be handed off later.</p>
          </div>
        </div>
      ) : null}

      <EditArtifactDialog detail={detail} open={editOpen} onOpenChange={setEditOpen} onSaved={reload} />
      <RenameArtifactDialog artifact={summary} open={renameOpen} onOpenChange={setRenameOpen} onRenamed={reload} />
    </div>
  );
}

export function ArtifactsPage() {
  const rpc = useBotModeRpc();
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ArtifactKind | "">("");
  const [view, setView] = useState<ArtifactListView>("all");
  const [items, setItems] = useState<ArtifactSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [token, setToken] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const reload = useCallback(() => setToken((value) => value + 1), []);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    rpc
      .call("artifacts.list", {
        ...(query ? { search: query } : {}),
        ...(kind ? { kind } : {}),
        view,
        limit: PAGE_SIZE,
        offset: 0,
      })
      .then((result) => {
        if (cancelled) return;
        setItems(result.items);
        setTotal(result.total);
        setHasMore(result.items.length < result.total);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, query, rpc, token, view]);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, reload);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const next = await rpc.call("artifacts.list", {
        ...(query ? { search: query } : {}),
        ...(kind ? { kind } : {}),
        view,
        limit: PAGE_SIZE,
        offset: items.length,
      });
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...next.items.filter((item) => !seen.has(item.id))];
      });
      setTotal(next.total);
      setHasMore(items.length + next.items.length < next.total);
    } catch (cause) {
      showError(cause, "Couldn’t load more artifacts.");
    } finally {
      setLoadingMore(false);
    }
  };

  const filtered = useMemo(() => query.length > 0 || kind !== "" || view !== "all", [kind, query, view]);

  if (selectedId) {
    return (
      <PageShell title="Artifacts" subtitle="Documents, decks, dashboards, sheets, diagrams and pages your Bots and you make.">
        <ArtifactDetailView artifactId={selectedId} onBack={() => setSelectedId(null)} />
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Artifacts"
      subtitle="Documents, decks, dashboards, sheets, diagrams and pages your Bots and you make."
      actions={
        <button type="button" className="openbot-button openbot-button-primary" onClick={() => setCreateOpen(true)}>
          <IconPlus aria-hidden="true" size={16} />
          New artifact
        </button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex flex-1 items-center">
          <IconSearch aria-hidden="true" size={16} className="absolute left-3 muted" />
          <input
            className="openbot-input w-full pl-9"
            aria-label="Search artifacts"
            placeholder="Search artifacts"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
        <select className="openbot-input w-auto" aria-label="Filter by kind" value={kind} onChange={(event) => setKind(event.target.value as ArtifactKind | "")}>
          <option value="">All kinds</option>
          {KINDS.map((value) => (
            <option key={value} value={value}>
              {KIND_LABELS[value]}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1 rounded-lg bg-foreground/5 p-1" role="group" aria-label="Artifact view">
          {VIEWS.map((entry) => (
            <button
              key={entry.value}
              type="button"
              aria-pressed={view === entry.value}
              className={`rounded-md px-3 py-1.5 text-sm ${view === entry.value ? "bg-background font-medium shadow-sm" : "muted hover:bg-foreground/5"}`}
              onClick={() => setView(entry.value)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <button type="button" className="openbot-button openbot-button-ghost" aria-label="Refresh artifacts" onClick={reload}>
          <IconRefresh aria-hidden="true" size={16} />
        </button>
      </div>

      {error ? <ErrorAlert message={errorText(error, "Couldn’t load artifacts.")} onRetry={reload} /> : null}
      {loading && items.length === 0 ? <LoadingBlock label="Loading artifacts…" /> : null}

      {!loading && !error && items.length === 0 ? (
        filtered ? (
          <EmptyState
            title="No matching artifacts"
            description="Try a different search, kind or view."
            action={
              <button
                type="button"
                className="openbot-button openbot-button-secondary"
                onClick={() => {
                  setSearchInput("");
                  setKind("");
                  setView("all");
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            title="No artifacts yet"
            description="Create one yourself or ask a Bot to make a document, deck, dashboard, sheet, diagram or page."
            action={
              <button type="button" className="openbot-button openbot-button-primary" onClick={() => setCreateOpen(true)}>
                <IconPlus aria-hidden="true" size={16} />
                New artifact
              </button>
            }
          />
        )
      ) : null}

      {items.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="openbot-card flex flex-col items-start gap-2 p-4 text-left transition hover:border-foreground/20"
              onClick={() => setSelectedId(item.id)}
            >
              <div className="flex w-full items-start justify-between gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-foreground/5">
                  <IconLayoutCollage aria-hidden="true" size={18} />
                </span>
                <KindBadge kind={item.kind} />
              </div>
              <span className="line-clamp-2 text-sm font-semibold">{item.title}</span>
              <span className="text-xs muted">
                v{item.currentVersion} · {item.author.name}
              </span>
              <span className="text-xs muted">{formatWhen(item.updatedAt)}</span>
              {item.pinned || item.visibility !== "private" ? (
                <span className="flex flex-wrap gap-1 text-[11px] muted">
                  {item.pinned ? <span className="rounded bg-foreground/10 px-1.5 py-0.5">Pinned</span> : null}
                  {item.visibility !== "private" ? (
                    <span className="rounded bg-foreground/10 px-1.5 py-0.5 capitalize">{item.visibility}</span>
                  ) : null}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {hasMore ? (
        <div className="flex justify-center">
          <button type="button" className="openbot-button openbot-button-secondary" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? "Loading…" : `Load more (${items.length} of ${total})`}
          </button>
        </div>
      ) : null}

      <CreateArtifactDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(artifactId) => {
          reload();
          setSelectedId(artifactId);
        }}
      />
    </PageShell>
  );
}
