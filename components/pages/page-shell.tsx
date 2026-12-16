import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { IconAlertTriangle, IconRefresh } from "../icons";

export function PageShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div data-openbot-page data-bot-mode-root data-bb-plugin="bot-mode" data-bb-plugin-root className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="page-shell flex flex-col gap-6 pb-16">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="page-title">{title}</h1>
            {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
        {children}
        <Toaster position="bottom-right" />
      </div>
    </div>
  );
}

export function ErrorAlert({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="openbot-card flex items-center justify-between gap-3 border-destructive/30 p-4 text-sm">
      <span className="flex items-center gap-2">
        <IconAlertTriangle aria-hidden="true" size={18} />
        {message}
      </span>
      {onRetry ? (
        <button type="button" className="openbot-button openbot-button-secondary" onClick={onRetry}>
          <IconRefresh aria-hidden="true" size={16} />
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="openbot-card flex flex-col items-center gap-3 px-6 py-12 text-center">
      <h2 className="text-base font-semibold">{title}</h2>
      {description ? <p className="max-w-md text-sm muted">{description}</p> : null}
      {action}
    </div>
  );
}

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      <div className="h-16 animate-pulse rounded-xl bg-foreground/5" />
      <div className="h-16 animate-pulse rounded-xl bg-foreground/5" />
    </div>
  );
}
