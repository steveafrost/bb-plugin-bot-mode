import type { ReactNode } from "react";

export function SectionPanel({
  title,
  actions,
  hidden,
  children,
  dataPanel,
}: {
  title: string;
  actions?: ReactNode;
  hidden?: boolean;
  children: ReactNode;
  dataPanel: string;
}) {
  return (
    <section data-bot-mode-panel={dataPanel} hidden={hidden} className="flex min-h-0 flex-1 flex-col">
      <div className="panel-header">
        <h2 className="panel-title">{title}</h2>
        {actions ? <div className="flex items-center gap-0.5">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
