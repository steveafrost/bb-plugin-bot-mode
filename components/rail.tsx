import { useEffect, useState } from "react";
import { experimental_showErrorToast, experimental_useSidebarNavigation, useBbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { OPENBOT_ORB } from "../lib/orb-palette";
import { BotOrbArt } from "./bot-orb";
import { IconArrowTurnBackward, type Icon } from "./icons";
import { setOpenBotSection, useOpenBotRoute } from "../lib/route-view";
import { SECTIONS, type SectionDef, type SectionId } from "../lib/sections";
import { useBotModeSnapshot, useNeedsYouOpen } from "../hooks/useBotModeData";
import { applySidebarMode } from "../lib/sidebar-prefs";

function HomeOrb() {
  return (
    <span
      aria-label="OpenBot"
      className="bot-orb inline-block shrink-0 rounded-full"
      data-palette="periwinkle"
      data-state="idle"
      data-variant="static"
      role="img"
      style={{ width: 28, height: 28 }}
    >
      <BotOrbArt look={{ ...OPENBOT_ORB, tilt: 0 }} size={28} />
    </span>
  );
}

function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

function StripItem({
  section,
  active,
  badge,
  onSelect,
}: {
  section: SectionDef;
  active: boolean;
  badge: string | null;
  onSelect: () => void;
}) {
  const Icon = section.icon;
  return (
    <button
      type="button"
      className="strip-item"
      data-active={active ? "true" : undefined}
      aria-current={active ? "page" : undefined}
      aria-pressed={active}
      aria-label={section.label}
      title={section.label}
      onClick={onSelect}
    >
      {active ? <span aria-hidden="true" className="strip-active-bar" /> : null}
      <span className="strip-icon" data-slot="strip-icon">
        <Icon aria-hidden="true" size={20} stroke={1.5} />
        {badge ? (
          <span className="strip-badge" aria-hidden="true">
            {badge}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function OpenBotRail() {
  const sdk = useSdk();
  const [switching, setSwitching] = useState(false);
  const nav = experimental_useSidebarNavigation();
  const navigate = useBbNavigate();
  const route = useOpenBotRoute();
  const snapshot = useBotModeSnapshot();
  const needsYou = useNeedsYouOpen();

  useEffect(() => {
    if (nav.isHomeActive) setOpenBotSection(null);
  }, [nav.isHomeActive]);

  const active: SectionId | null = nav.isHomeActive ? "chats" : route.section;
  const waitingCount = snapshot.data?.needsYouOpenCount ?? needsYou.data?.filter((item) => item.status === "open").length ?? 0;
  const botsWithWaiting = new Set((needsYou.data ?? []).map((item) => item.botId).filter(Boolean));

  const useClassicSidebar = async () => {
    setSwitching(true);
    try {
      await applySidebarMode(sdk.system.uiPreferences, "classic");
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: "Couldn’t switch to bb’s sidebar." });
    } finally {
      setSwitching(false);
    }
  };

  const go = (section: SectionDef) => {
    if (section.id === "chats") {
      setOpenBotSection(null);
      nav.actions.goHome();
      return;
    }
    setOpenBotSection(section.id);
    try {
      navigate.toPluginPanel("openbot", { subPath: section.subPath });
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: "Couldn’t open that page." });
    }
  };

  return (
    <nav data-bot-mode-rail data-bot-mode-root data-bb-plugin="bot-mode" data-bb-plugin-root aria-label="OpenBot sections">
      <button type="button" className="strip-home" aria-label="OpenBot" title="OpenBot" onClick={() => { setOpenBotSection(null); nav.actions.goHome(); }}>
        <span className="flex size-9 items-center justify-center rounded-lg">
          <HomeOrb />
        </span>
      </button>
      {SECTIONS.map((section) => (
        <StripItem
          key={section.id}
          section={section}
          active={active === section.id}
          badge={
            section.id === "chief-of-staff"
              ? badgeText(waitingCount)
              : section.id === "bots"
                ? badgeText(botsWithWaiting.size)
                : null
          }
          onSelect={() => go(section)}
        />
      ))}
      <button
        type="button"
        className="strip-item mt-auto"
        aria-label="Use bb sidebar"
        title="Switch to bb sidebar"
        disabled={switching}
        onClick={() => void useClassicSidebar()}
      >
        <span className="strip-icon" data-slot="strip-icon">
          <IconArrowTurnBackward aria-hidden="true" size={20} stroke={1.5} />
        </span>
      </button>
    </nav>
  );
}

