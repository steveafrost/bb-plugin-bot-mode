import { useEffect, useState } from "react";
import type { PluginThreadListProps } from "@get-bb/plugin-sdk/app";
import { useOpenBotSectionFromLocation } from "../lib/route-view";
import { BotsPanel } from "./bots-panel";
import { ConversationsPanel } from "./conversations-panel";

/**
 * bb's sidebar thread list is replaced wholesale by this panel. OpenBot keeps two
 * panels alive side by side: Bots is mounted lazily the first time it is opened
 * and afterwards hidden rather than unmounted, so its search and scroll survive.
 */
export function OpenBotPanel({ onNavigate, activeThreadId }: PluginThreadListProps) {
  const section = useOpenBotSectionFromLocation();
  const isBots = section === "bots";
  const [botsShown, setBotsShown] = useState(isBots);

  useEffect(() => {
    if (isBots) setBotsShown(true);
  }, [isBots]);

  return (
    <div data-bot-mode-root data-bot-mode-panel-root data-bb-plugin="bot-mode" data-bb-plugin-root className="flex h-full min-h-0 flex-col">
      <ConversationsPanel
        dataPanel="conversations"
        hidden={isBots}
        onNavigate={onNavigate}
        activeThreadId={activeThreadId}
      />
      {botsShown ? (
        <BotsPanel dataPanel="bots" hidden={!isBots} onNavigate={onNavigate} />
      ) : null}
    </div>
  );
}
