import { useCallback, useEffect, useState } from "react";
import {
  experimental_showErrorToast,
  useBbContext,
  useBbNavigate,
  useRealtime,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type {
  Bot,
  SkillItem,
  SkillStatus,
} from "../../contract";
import { BOT_MODE_CHANGED_CHANNEL } from "../../lib/realtime";
import { errorText, useBotModeRpc, useBotModeSnapshot, useOrderedBots } from "../../hooks/useBotModeData";
import { IconPencil, IconPlus, IconRefresh, IconSearch } from "../icons";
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

function parseToolsInput(value: string): string[] {
  const seen = new Set<string>();
  const tools: string[] = [];
  for (const part of value.split(/[,\n]/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    tools.push(trimmed);
  }
  return tools;
}

function botNamesFor(skill: SkillItem, bots: Bot[]): string[] {
  const names: string[] = [];
  for (const botId of skill.botIds) {
    const bot = bots.find((entry) => entry.id === botId);
    names.push(bot ? bot.name : botId);
  }
  return names;
}

function SkillEditorDialog({
  open,
  onOpenChange,
  skill,
  bots,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  skill: SkillItem | null;
  bots: Bot[];
  onSaved: () => void;
}) {
  const rpc = useBotModeRpc();
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [instructions, setInstructions] = useState("");
  const [toolsInput, setToolsInput] = useState("");
  const [botIds, setBotIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSlug(skill?.slug ?? "");
    setTitle(skill?.title ?? "");
    setSummary(skill?.summary ?? "");
    setInstructions(skill?.instructions ?? "");
    setToolsInput(skill?.tools.join(", ") ?? "");
    setBotIds(skill?.botIds ?? []);
    setError(null);
  }, [open, skill]);

  const toggleBot = (botId: string) => {
    setBotIds((current) =>
      current.includes(botId) ? current.filter((id) => id !== botId) : [...current, botId],
    );
  };

  const submit = async () => {
    const trimmedTitle = title.trim();
    const trimmedInstructions = instructions.trim();
    if (!trimmedTitle) {
      setError("Give the skill a title.");
      return;
    }
    if (!trimmedInstructions) {
      setError("Write the instructions the Bot should follow.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: trimmedTitle,
        summary: summary.trim(),
        instructions: trimmedInstructions,
        tools: parseToolsInput(toolsInput),
        botIds,
      };
      if (skill) {
        await rpc.call("skills.update", { slug: skill.slug, ...payload });
        toast.success("Skill saved");
      } else {
        await rpc.call("skills.create", { ...payload, slug: slug.trim() || undefined });
        toast.success("Skill created");
      }
      onOpenChange(false);
      onSaved();
    } catch (cause) {
      setError(errorText(cause, "Couldn’t save the skill."));
      showError(cause, "Couldn’t save the skill.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{skill ? "Edit skill" : "New skill"}</DialogTitle>
          <DialogDescription>
            A skill is a reusable procedure you assign to Bots. Assigned skills are added to their instructions.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Title</span>
            <input
              className="openbot-input"
              aria-label="Title"
              maxLength={120}
              placeholder="Weekly standup"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Command name</span>
            <input
              className="openbot-input"
              aria-label="Command name"
              maxLength={40}
              placeholder="weekly-standup"
              disabled={Boolean(skill)}
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
            />
            <span className="text-xs muted">Lowercase letters, numbers and hyphens. Shown as /command.</span>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Summary</span>
            <input
              className="openbot-input"
              aria-label="Summary"
              maxLength={300}
              placeholder="One line shown beside the skill"
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Instructions</span>
            <textarea
              className="openbot-textarea"
              aria-label="Instructions"
              rows={7}
              maxLength={20000}
              placeholder="Collect shipped work, open risks and next steps, then post the update."
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Tools named</span>
            <input
              className="openbot-input"
              aria-label="Tools named"
              placeholder="linear/list_issues, github/create_pr"
              value={toolsInput}
              onChange={(event) => setToolsInput(event.target.value)}
            />
            <span className="text-xs muted">Comma-separated names for reference; naming a tool does not grant access.</span>
          </label>
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="font-medium">Assign to Bots</legend>
            {bots.length === 0 ? (
              <p className="text-xs muted">No active Bots yet.</p>
            ) : (
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {bots.map((bot) => (
                  <label key={bot.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={botIds.includes(bot.id)}
                      onChange={() => toggleBot(bot.id)}
                    />
                    <span>{bot.name}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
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
            {saving ? "Saving…" : skill ? "Save skill" : "Create skill"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InstalledBbSkills() {
  const sdk = useSdk();
  const context = useBbContext();
  const [rows, setRows] = useState<Array<{ id: string; name: string; description: string | null; filePath: string; pluginId: string | null }> | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!context.projectId) {
      setRows([]);
      return;
    }
    let cancelled = false;
    sdk.skills
      .list({ projectId: context.projectId, environmentId: null })
      .then((result) => {
        if (!cancelled) setRows(result.skills);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      });
    return () => {
      cancelled = true;
    };
  }, [context.projectId, sdk]);

  if (error) {
    return <p className="text-sm text-destructive">Couldn’t load BB skills: {errorText(error, "unknown error")}</p>;
  }
  if (rows === undefined) {
    return <p className="text-sm muted">Loading installed skills…</p>;
  }
  if (rows.length === 0) {
    return <p className="text-sm muted">No skills are installed in this project yet.</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((skill) => (
        <li key={skill.id} className="flex flex-col gap-1 rounded-lg border border-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{skill.name}</span>
            {skill.pluginId ? (
              <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">{skill.pluginId}</span>
            ) : null}
          </div>
          {skill.description ? <p className="text-sm muted">{skill.description}</p> : null}
          <p className="text-xs muted">{skill.filePath}</p>
        </li>
      ))}
    </ul>
  );
}

export function SkillsPage() {
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const bots = useOrderedBots(snapshot.data);
  const [status, setStatus] = useState<SkillStatus | undefined>(undefined);
  const [skills, setSkills] = useState<SkillItem[] | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [token, setToken] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SkillItem | null>(null);
  const [busySlug, setBusySlug] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const reload = useCallback(() => setToken((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    rpc
      .call("skills.status", null)
      .then(async (nextStatus) => {
        if (cancelled) return;
        setStatus(nextStatus);
        if (!nextStatus.available) {
          setSkills(undefined);
          return;
        }
        const result = await rpc.call("skills.list", { query: query || undefined });
        if (!cancelled) setSkills(result.skills);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      });
    return () => {
      cancelled = true;
    };
  }, [query, token, rpc]);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, reload);

  const openCreate = () => {
    setEditing(null);
    setEditorOpen(true);
  };

  const openEdit = (skill: SkillItem) => {
    setEditing(skill);
    setEditorOpen(true);
  };

  const approve = async (skill: SkillItem) => {
    setBusySlug(skill.slug);
    try {
      await rpc.call("skills.update", { slug: skill.slug, reviewState: "confirmed" });
      toast.success("Skill approved");
      reload();
    } catch (cause) {
      showError(cause, "Couldn’t approve the skill.");
    } finally {
      setBusySlug(null);
    }
  };

  const remove = async (skill: SkillItem, label: string) => {
    if (!window.confirm(`${label} “${skill.title}”? This cannot be undone.`)) return;
    setBusySlug(skill.slug);
    try {
      await rpc.call("skills.delete", { slug: skill.slug });
      toast.success(label === "Delete" ? "Skill deleted" : "Proposal removed");
      reload();
    } catch (cause) {
      showError(cause, `Couldn’t ${label.toLowerCase()} the skill.`);
    } finally {
      setBusySlug(null);
    }
  };

  const available = status?.available === true;
  const proposed = (skills ?? []).filter((skill) => skill.reviewState === "proposed");
  const confirmed = (skills ?? []).filter((skill) => skill.reviewState === "confirmed");
  const isPending = status === undefined || (available && skills === undefined);

  return (
    <PageShell
      title="Skills"
      subtitle="Reusable procedures you assign to Bots, stored in Basic Memory."
      actions={
        <>
          <button
            type="button"
            className="openbot-button openbot-button-secondary"
            onClick={reload}
            aria-label="Refresh skills"
          >
            <IconRefresh />
          </button>
          <button
            type="button"
            className="openbot-button openbot-button-primary"
            disabled={!available}
            onClick={openCreate}
          >
            <IconPlus /> New skill
          </button>
        </>
      }
    >
      {error ? (
        <ErrorAlert message={errorText(error, "Couldn’t load skills.")} onRetry={reload} />
      ) : isPending ? (
        <LoadingBlock label="Loading skills…" />
      ) : status && !status.available ? (
        <section className="openbot-card flex flex-col gap-2 p-5">
          <h2 className="section-label">Basic Memory skills aren’t available</h2>
          <p className="text-sm muted">
            {status.error ?? "Basic Memory is not reachable on this machine."}
          </p>
          <p className="text-xs muted">
            Skills are stored in Basic Memory project “{status.project}”. Install Basic Memory or point
            BOT_MODE_BM_BIN at the bm executable, then refresh.
          </p>
        </section>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 muted">
                <IconSearch />
              </span>
              <input
                className="openbot-input w-full pl-9"
                aria-label="Search skills"
                placeholder="Search skills…"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
            </div>
          </div>

          {proposed.length > 0 ? (
            <section className="flex flex-col gap-3">
              <h2 className="section-label">Proposed by Bots</h2>
              {proposed.map((skill) => {
                const proposer = skill.proposedByBotId
                  ? bots.find((bot) => bot.id === skill.proposedByBotId)?.name ?? "a Bot"
                  : "a Bot";
                const busy = busySlug === skill.slug;
                return (
                  <article key={skill.slug} className="openbot-card flex flex-col gap-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold">{skill.title} <span className="muted">/{skill.slug}</span></h3>
                        <p className="text-xs muted">Proposed by {proposer}{skill.createdAt ? ` · ${formatWhen(skill.createdAt)}` : ""}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="openbot-button openbot-button-primary"
                          disabled={busy}
                          onClick={() => void approve(skill)}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="openbot-button openbot-button-secondary"
                          disabled={busy}
                          onClick={() => openEdit(skill)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="openbot-button openbot-button-danger"
                          disabled={busy}
                          onClick={() => void remove(skill, "Discard")}
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                    {skill.summary ? <p className="text-sm">{skill.summary}</p> : null}
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-xs">{skill.instructions}</pre>
                    <p className="text-xs muted">Not active on any Bot until you approve it and assign it.</p>
                  </article>
                );
              })}
            </section>
          ) : null}

          <section className="flex flex-col gap-3">
            <h2 className="section-label">Your skills</h2>
            {confirmed.length === 0 ? (
              <EmptyState
                title="No skills yet"
                description="Create a skill for a procedure you reuse, or assign one to a Bot from its page."
              />
            ) : (
              confirmed.map((skill) => {
                const names = botNamesFor(skill, bots);
                const busy = busySlug === skill.slug;
                return (
                  <article key={skill.slug} className="openbot-card flex flex-col gap-2 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold">{skill.title} <span className="muted">/{skill.slug}</span></h3>
                        {skill.summary ? <p className="text-sm muted">{skill.summary}</p> : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="openbot-button openbot-button-secondary"
                          disabled={busy}
                          onClick={() => openEdit(skill)}
                        >
                          <IconPencil /> Edit
                        </button>
                        <button
                          type="button"
                          className="openbot-button openbot-button-danger"
                          disabled={busy}
                          onClick={() => void remove(skill, "Delete")}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs muted">
                      <span>{names.length > 0 ? `Assigned to ${names.join(", ")}` : "Not assigned to any Bot yet"}</span>
                      {skill.tools.length > 0 ? <span>Tools: {skill.tools.join(", ")}</span> : null}
                      <span>Updated {formatWhen(skill.updatedAt)}</span>
                    </div>
                  </article>
                );
              })
            )}
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="section-label">Bot Mode skill</h2>
            <div className="openbot-card p-4 text-sm muted">
              Bot Mode gives your Bots the tools to message each other, read conversations, record reviews, and
              bring work that needs you to the Chief of Staff.
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="section-label">Installed in BB</h2>
            <div className="openbot-card p-4">
              <InstalledBbSkills />
            </div>
          </section>
        </>
      )}

      <SkillEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        skill={editing}
        bots={bots}
        onSaved={reload}
      />
    </PageShell>
  );
}

export function BotSkillsCard({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [status, setStatus] = useState<SkillStatus | undefined>(undefined);
  const [skills, setSkills] = useState<SkillItem[] | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [token, setToken] = useState(0);

  const reload = useCallback(() => setToken((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    rpc
      .call("skills.status", null)
      .then(async (nextStatus) => {
        if (cancelled) return;
        setStatus(nextStatus);
        if (!nextStatus.available) {
          setSkills(undefined);
          return;
        }
        const result = await rpc.call("skills.list", {});
        if (!cancelled) setSkills(result.skills);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      });
    return () => {
      cancelled = true;
    };
  }, [rpc, token]);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, reload);

  const toggle = async (skill: SkillItem, assigned: boolean) => {
    setBusySlug(skill.slug);
    try {
      const botIds = assigned
        ? [...skill.botIds, bot.id]
        : skill.botIds.filter((id) => id !== bot.id);
      await rpc.call("skills.update", { slug: skill.slug, botIds });
      reload();
    } catch (cause) {
      showError(cause, "Couldn’t update the Bot’s skills.");
    } finally {
      setBusySlug(null);
    }
  };

  const available = status?.available === true;
  const confirmed = (skills ?? []).filter((skill) => skill.reviewState === "confirmed");
  const proposedCount = (skills ?? []).filter((skill) => skill.reviewState === "proposed").length;

  return (
    <section className="openbot-card flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="section-label">Skills</h2>
          <p className="text-sm muted">Procedures this Bot is told to follow. Changes apply to its next conversation turn.</p>
        </div>
        <button
          type="button"
          className="openbot-button openbot-button-secondary"
          onClick={() => navigate.toPluginPanel("openbot", { subPath: "skills" })}
        >
          Open Skills
        </button>
      </div>
      {error ? (
        <ErrorAlert message={errorText(error, "Couldn’t load skills.")} onRetry={reload} />
      ) : status === undefined || (available && skills === undefined) ? (
        <LoadingBlock label="Loading skills…" />
      ) : !available ? (
        <p className="text-sm muted">{status?.error ?? "Skills are not available on this machine."}</p>
      ) : confirmed.length === 0 ? (
        <p className="text-sm muted">No skills yet. Create one on the Skills page and assign it to this Bot.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {confirmed.map((skill) => {
            const assigned = skill.botIds.includes(bot.id);
            const busy = busySlug === skill.slug;
            return (
              <li key={skill.slug} className="flex items-start gap-3 rounded-lg border border-border p-3">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  aria-label={`Assign ${skill.title}`}
                  checked={assigned}
                  disabled={busy}
                  onChange={(event) => void toggle(skill, event.target.checked)}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{skill.title} <span className="muted">/{skill.slug}</span></div>
                  {skill.summary ? <p className="text-xs muted">{skill.summary}</p> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {proposedCount > 0 ? (
        <p className="text-xs muted">
          {proposedCount === 1 ? "1 proposed skill is waiting" : `${proposedCount} proposed skills are waiting`} for your approval on the Skills page.
        </p>
      ) : null}
    </section>
  );
}
