import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk/app";

type UiPreferences = PluginBrowserBbSdk["system"]["uiPreferences"];

export type SidebarMode = "openbot" | "classic";

const SIDEBAR_PROVIDERS = {
  openbot: {
    navigation: "bot-mode/strip",
    threadList: "bot-mode/panel",
  },
  classic: {
    navigation: "navigation/rail",
    threadList: "thread-list/thread-list",
  },
} as const;

/**
 * Swap bb's exclusive sidebar slots between OpenBot's sidebar and bb's own
 * sidebar. The host stores each slot independently with its own revision, so
 * read both current revisions before writing either.
 */
export async function applySidebarMode(ui: UiPreferences, mode: SidebarMode): Promise<void> {
  const current = await ui.list();
  await writeSidebarMode(ui, current.preferences, mode);
}

/**
 * Same as applySidebarMode, but skips the writes when both slots already point
 * at the requested sidebar. Opening the OpenBot plugin panel uses this so it
 * does not churn the host's sidebar slots when OpenBot is already active.
 */
export async function ensureSidebarMode(ui: UiPreferences, mode: SidebarMode): Promise<void> {
  const current = await ui.list();
  const target = SIDEBAR_PROVIDERS[mode];
  if (
    current.preferences["sidebar.navigationProvider"].value === target.navigation &&
    current.preferences["sidebar.threadListProvider"].value === target.threadList
  ) {
    return;
  }
  await writeSidebarMode(ui, current.preferences, mode);
}

async function writeSidebarMode(
  ui: UiPreferences,
  preferences: Awaited<ReturnType<UiPreferences["list"]>>["preferences"],
  mode: SidebarMode,
): Promise<void> {
  const target = SIDEBAR_PROVIDERS[mode];
  await ui.set({
    expectedRevision: preferences["sidebar.navigationProvider"].revision,
    key: "sidebar.navigationProvider",
    value: target.navigation,
  });
  await ui.set({
    expectedRevision: preferences["sidebar.threadListProvider"].revision,
    key: "sidebar.threadListProvider",
    value: target.threadList,
  });
}
