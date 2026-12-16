import "./style.css";
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { OpenBotPanel } from "./components/panel";
import { OpenBotNavPanel, BotModeSettingsSection } from "./components/pages/openbot-pages";
import { OpenBotRail } from "./components/rail";

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "openbot",
    title: "OpenBot",
    icon: "Bot",
    path: "openbot",
    component: OpenBotNavPanel,
  });

  app.slots.experimental_sidebarNavigation({
    id: "strip",
    title: "OpenBot",
    description: "OpenBot’s section strip for Chats, Chief of Staff, Bots, Routines, Memory, Skills, Artifacts, and Apps.",
    placement: "rail",
    component: OpenBotRail,
  });

  app.slots.experimental_threadList({
    id: "panel",
    title: "OpenBot",
    description: "OpenBot’s Bots and Conversations panel.",
    component: OpenBotPanel,
  });

  app.slots.settingsSection({
    id: "bot-mode",
    title: "Bot Mode",
    description: "Proactivity, brief schedule, and per-Bot focuses.",
    component: BotModeSettingsSection,
  });
});
