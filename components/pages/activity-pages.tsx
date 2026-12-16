import { useEffect, useState } from "react";
import { experimental_showErrorToast, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { ActivityItem, ActivityKind, ActivityListOutput, Bot } from "../../contract";
import { errorText, useBotModeRpc } from "../../hooks/useBotModeData";
import { IconAlertTriangle, IconArrowRight, IconCheck, IconX } from "../icons";
import { ErrorAlert, LoadingBlock } from "./page-shell";

const KIND_LABEL: Record<ActivityKind, string> = {
  "needs-you": "Needs you",
  approval: "Approval",
  review: "Review",
  message: "Message",
  artifact: "Artifact",
  routine: "Routine",
  look: "Look",
};

function formatWhen(value: number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function BotApprovalsCard({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = () => setTick((n) => n + 1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    rpc
      .call("needsYou.list", {})
      .then((list) => {
        if (cancelled) return;
        const rows = (list as Array<Record<string, unknown>>).filter(
          (item) => item.kind === "approval" && item.botId === bot.id,
        );
        setItems(rows);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(errorText(cause, "Couldn’t load approvals."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.id, tick]);

  const resolve = async (id: string, status: "resolved" | "dismissed") => {
    setBusyId(id);
    try {
      await rpc.call("needsYou.resolve", { id, status });
      toast.success(status === "resolved" ? "Approved" : "Denied");
      reload();
    } catch (cause) {
      experimental_showErrorToast({ error: cause, fallbackMessage: "Couldn’t update that approval." });
    } finally {
      setBusyId(null);
    }
  };

  if (error) return <ErrorAlert message={error} onRetry={reload} />;
  if (loading) return <LoadingBlock label="Loading approvals…" />;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm muted">
        Approval requests this Bot raised. bb’s own permission settings decide which tools a Bot may run; resolving
        or denying here records your answer for the Bot.
      </p>
      {items.length === 0 ? (
        <div className="openbot-card p-6 text-sm muted">No approval requests from this Bot.</div>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const id = String(item.id);
            const status = String(item.status ?? "open");
            const threadId = typeof item.threadId === "string" ? item.threadId : null;
            return (
              <li key={id} className="openbot-card flex flex-wrap items-start gap-3 p-3">
                <IconAlertTriangle aria-hidden="true" size={16} />
                <div className="min-w-[12rem] flex-1">
                  <p className="text-sm font-medium">{String(item.title ?? "")}</p>
                  {typeof item.detail === "string" && item.detail ? (
                    <p className="mt-1 whitespace-pre-wrap text-xs muted">{item.detail}</p>
                  ) : null}
                  <p className="mt-1 text-xs muted">
                    {formatWhen(Number(item.resolvedAt ?? item.createdAt ?? 0))} · {status}
                    {item.urgency === "now" ? " · now" : ""}
                  </p>
                </div>
                {status === "open" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {threadId ? (
                      <button
                        type="button"
                        className="openbot-button openbot-button-secondary"
                        onClick={() => navigate.toThread(threadId)}
                      >
                        <IconArrowRight aria-hidden="true" size={16} />
                        Open conversation
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="openbot-button openbot-button-primary"
                      disabled={busyId === id}
                      onClick={() => void resolve(id, "resolved")}
                    >
                      <IconCheck aria-hidden="true" size={16} />
                      Allow once
                    </button>
                    <button
                      type="button"
                      className="openbot-button openbot-button-ghost"
                      disabled={busyId === id}
                      onClick={() => void resolve(id, "dismissed")}
                    >
                      <IconX aria-hidden="true" size={16} />
                      Deny
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function BotActivityCard({ bot }: { bot: Bot }) {
  const rpc = useBotModeRpc();
  const navigate = useBbNavigate();
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    rpc
      .call("activity.list", { botId: bot.id, limit: 50 })
      .then((output) => {
        if (cancelled) return;
        setItems((output as ActivityListOutput).items);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(errorText(cause, "Couldn’t load activity."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.id, tick]);

  if (error) return <ErrorAlert message={error} onRetry={() => setTick((n) => n + 1)} />;
  if (loading) return <LoadingBlock label="Loading activity…" />;
  if (items.length === 0) {
    return (
      <div className="openbot-card p-6 text-sm muted">
        Nothing recorded yet. Needs-you items, reviews, messages, artifacts, routines, and looks show up here.
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={item.id} className="openbot-card flex flex-wrap items-start gap-3 p-3">
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] muted">{KIND_LABEL[item.kind]}</span>
          <div className="min-w-[12rem] flex-1">
            <p className="text-sm font-medium">{item.title}</p>
            {item.detail ? <p className="mt-1 whitespace-pre-wrap text-xs muted">{item.detail}</p> : null}
            <p className="mt-1 text-xs muted">
              {formatWhen(item.at)}
              {item.botName ? ` · ${item.botName}` : ""}
            </p>
          </div>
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
        </li>
      ))}
    </ul>
  );
}

export { BotActivityCard, BotApprovalsCard };
