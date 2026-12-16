// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { Bot, BotModeSnapshot, NeedsYouItem } from "../contract";
import { resetBotModeDataForTests } from "../hooks/useBotModeData";
import { setOpenBotSection } from "../lib/route-view";

const app = await loadPluginApp(() => import("../app"));

function OriginalPlaceholder() {
  return null;
}

function threadListProps() {
  return {
    activeProjectId: "p1",
    isCompactViewport: false,
    onNavigate: () => {},
    activeThreadId: null,
    experimental_scrollElement: document.createElement("div"),
  };
}

const SETTINGS = {
  proactivityEnabled: true,
  chiefBriefEnabled: true,
  briefHour: 8,
  briefDays: "weekdays",
  checkinIntervalHours: 4,
};

function makeBot(id: string, name: string, extra: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    role: "Researcher",
    instructions: "",
    avatar: null,
    memory: "",
    order: 0,
    pinned: false,
    isChief: false,
    archived: false,
    agentProviderId: null,
    agentModel: null,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

const ACP_AGENTS = [
  { id: "acp-hermes-agent", displayName: "Hermes Agent", enabled: false, available: true },
  { id: "acp-fx", displayName: "fx", enabled: true, available: true },
];

const UI_PREFS = {
  preferences: {
    "sidebar.navigationProvider": { revision: 1, value: "bot-mode/strip" },
    "sidebar.threadListProvider": { revision: 80, value: "bot-mode/panel" },
  },
};

const CLASSIC_PREFS = {
  preferences: {
    "sidebar.navigationProvider": { revision: 4, value: "navigation/rail" },
    "sidebar.threadListProvider": { revision: 81, value: "thread-list/thread-list" },
  },
};

const BOTS = [
  makeBot("bot-chief", "Chief", { isChief: true, order: 0 }),
  makeBot("bot-helper", "Helper", { order: 1 }),
];

function makeSnapshot(extra: Partial<BotModeSnapshot> = {}): BotModeSnapshot {
  return {
    bots: BOTS,
    bindings: [],
    needsYouOpenCount: 2,
    settings: SETTINGS,
    proactivity: {},
    routines: [],
    chiefId: "bot-chief",
    ...extra,
  };
}

function makeNeedsYou(id: string, botId: string, title: string): NeedsYouItem {
  return {
    id,
    botId,
    threadId: "thread-1",
    kind: "decision",
    urgency: "today",
    title,
    detail: "A decision is waiting.",
    status: "open",
    createdAt: 1,
    resolvedAt: null,
  };
}

afterEach(() => {
  cleanup();
  setOpenBotSection(null);
  resetBotModeDataForTests();
});

describe("OpenBot rail", () => {
  it("renders OpenBot's section strip with badges and navigates to a section", async () => {
    const slot = renderSlot(
      app.experimentalSidebarNavigations[0]!,
      { isCompactViewport: false, placement: "rail", experimental_Original: OriginalPlaceholder },
      {
        sidebarNavigation: { isHomeActive: true },
        rpc: {
          snapshot: () => makeSnapshot({ needsYouOpenCount: 12 }),
          "needsYou.list": () => [
            makeNeedsYou("n1", "bot-helper", "One"),
            makeNeedsYou("n2", "bot-helper", "Two"),
          ],
        },
      },
    );

    const chief = await slot.findByRole("button", { name: "Chief of Staff" });
    await waitFor(() => expect(chief.textContent).toContain("9+"));
    expect(slot.getByRole("button", { name: "Bots" }).textContent).toContain("1");
    expect(slot.getByRole("button", { name: "Chats" }).getAttribute("aria-current")).toBe("page");
    expect(chief.querySelector('[data-slot="strip-icon"]')).not.toBeNull();
    expect(chief.querySelector('[data-slot="strip-label"]')).toBeNull();
    expect(chief.getAttribute("title")).toBe("Chief of Staff");
    expect(slot.getByRole("button", { name: "Use bb sidebar" }).className).toContain("mt-auto");

    fireEvent.click(slot.getByRole("button", { name: "Bots" }));
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toPluginPanel",
      path: "openbot",
      options: { subPath: "bots" },
    });

    fireEvent.click(slot.getByRole("button", { name: "Chats" }));
    expect(slot.inspection.sidebarNavigationCalls).toEqual(
      expect.arrayContaining([expect.objectContaining({ method: "goHome" })]),
    );

  });
});

describe("Sidebar toggle and ACP agents", () => {
  it("switches the rail back to bb's regular sidebar", async () => {
    const slot = renderSlot(
      app.experimentalSidebarNavigations[0]!,
      { isCompactViewport: false, placement: "rail", experimental_Original: OriginalPlaceholder },
      {
        sidebarNavigation: { isHomeActive: true },
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
        },
        sdk: {
          system: {
            uiPreferences: {
              list: (async () => UI_PREFS) as never,
              set: (async (args: { key: string; value: string; expectedRevision: number }) => ({
                key: args.key,
                revision: args.expectedRevision + 1,
                value: args.value,
              })) as never,
            },
          },
        },
      },
    );

    const button = await slot.findByRole("button", { name: "Use bb sidebar" });
    expect(button.querySelector(".icon-arrow-turn-backward")).not.toBeNull();
    expect(button.querySelector('[data-slot="strip-label"]')).toBeNull();
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(slot.inspection.sdkCalls.length).toBeGreaterThanOrEqual(3));
    expect(slot.inspection.sdkCalls).toEqual([
      { method: "system.uiPreferences.list", args: [] },
      {
        method: "system.uiPreferences.set",
        args: [{ expectedRevision: 1, key: "sidebar.navigationProvider", value: "navigation/rail" }],
      },
      {
        method: "system.uiPreferences.set",
        args: [{ expectedRevision: 80, key: "sidebar.threadListProvider", value: "thread-list/thread-list" }],
      },
    ]);
  });

  it("switches back to the OpenBot sidebar from Bot Mode settings", async () => {
    const slot = renderSlot(app.settingsSections[0]!, {}, {
      rpc: {
        snapshot: () => makeSnapshot({ bots: [] }),
        "needsYou.list": () => [],
        "agents.list": () => ACP_AGENTS,
      },
      sdk: {
        system: {
          uiPreferences: {
            list: (async () => UI_PREFS) as never,
            set: (async (args: { key: string; value: string; expectedRevision: number }) => ({
              key: args.key,
              revision: args.expectedRevision + 1,
              value: args.value,
            })) as never,
          },
        },
      },
    });

    fireEvent.click(await slot.findByRole("button", { name: "Use OpenBot sidebar" }));
    await waitFor(() =>
      expect(slot.inspection.sdkCalls).toContainEqual({
        method: "system.uiPreferences.set",
        args: [{ expectedRevision: 1, key: "sidebar.navigationProvider", value: "bot-mode/strip" }],
      }),
    );
    expect(slot.inspection.sdkCalls).toContainEqual({
      method: "system.uiPreferences.set",
      args: [{ expectedRevision: 80, key: "sidebar.threadListProvider", value: "bot-mode/panel" }],
    });
  });

  it("enables a disabled ACP agent such as Hermes from Bot Mode settings", async () => {
    let agents = ACP_AGENTS.map((agent) => ({ ...agent }));
    const slot = renderSlot(app.settingsSections[0]!, {}, {
      rpc: {
        snapshot: () => makeSnapshot({ bots: [] }),
        "needsYou.list": () => [],
        "agents.list": () => agents,
        "agents.setEnabled": (input: unknown) => {
          const { providerId, enabled } = input as { providerId: string; enabled: boolean };
          agents = agents.map((agent) => (agent.id === providerId ? { ...agent, enabled } : agent));
          return agents;
        },
      },
    });

    const enable = await slot.findByRole("button", { name: "Enable Hermes Agent" });
    await act(async () => {
      fireEvent.click(enable);
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual({
        method: "agents.setEnabled",
        input: { providerId: "acp-hermes-agent", enabled: true },
      }),
    );
    await waitFor(() => expect(slot.getByRole("button", { name: "Disable Hermes Agent" })).toBeTruthy());
  });
});

describe("OpenBot panel", () => {
  it("mounts Bots on first visit and keeps it mounted when hidden", async () => {
    setOpenBotSection("chats");
    const rpc = {
      snapshot: () => makeSnapshot(),
      "needsYou.list": () => [],
    };
    const slot = renderSlot(
      app.threadLists[0]!,
      threadListProps(),
      { rpc, context: { projectId: "p1" } },
    );

    await slot.findByRole("heading", { name: "Conversations" });
    expect(slot.container.querySelector('[data-bot-mode-panel="bots"]')).toBeNull();

    await act(async () => {
      setOpenBotSection("bots");
    });
    await waitFor(() =>
      expect(slot.container.querySelector('[data-bot-mode-panel="bots"]')).not.toBeNull(),
    );
    expect(
      slot.container.querySelector('[data-bot-mode-panel="conversations"]')?.hasAttribute("hidden"),
    ).toBe(true);

    await act(async () => {
      setOpenBotSection("chats");
    });
    await waitFor(() =>
      expect(
        slot.container.querySelector('[data-bot-mode-panel="bots"]')?.hasAttribute("hidden"),
      ).toBe(true),
    );
    expect(slot.container.querySelector('[data-bot-mode-panel="bots"]')).not.toBeNull();
  });

  it("filters conversations and shows OpenBot's no-match copy", async () => {
    setOpenBotSection("chats");
    const slot = renderSlot(
      app.threadLists[0]!,
      threadListProps(),
      {
        context: { projectId: "p1" },
        rpc: {
          snapshot: () =>
            makeSnapshot({
              bindings: [
                { threadId: "thread-1", botId: "bot-helper", isMain: true },
                { threadId: "thread-2", botId: "bot-helper", isMain: false },
              ],
            }),
          "needsYou.list": () => [],
          "threads.search": () => [],
        },
        sdk: {
          threads: {
            list: (async () => [
              {
                id: "thread-1",
                title: "Quarterly plan",
                status: "idle",
                updatedAt: 2,
                pinnedAt: null,
              },
              {
                id: "thread-2",
                title: "Hiring notes",
                status: "idle",
                updatedAt: 1,
                pinnedAt: null,
              },
            ]) as never,
          },
        },
      },
    );

    await slot.findByText("Quarterly plan");
    expect(slot.getByText("Hiring notes")).toBeTruthy();
    expect(slot.getByRole("heading", { name: "Recents" })).toBeTruthy();

    const search = slot.getByRole("textbox", { name: "Search conversations" });
    fireEvent.change(search, { target: { value: "zzz" } });
    await waitFor(() =>
      expect(slot.getByText("No conversations match your search")).toBeTruthy(),
    );
    expect(slot.getByText("No conversation has “zzz” in its name or recent messages.")).toBeTruthy();
  });

  it("shows server-side message matches for conversation search", async () => {
    const slot = renderSlot(
      app.threadLists[0]!,
      threadListProps(),
      {
        context: { projectId: "p1" },
        rpc: {
          snapshot: () =>
            makeSnapshot({
              bindings: [
                { threadId: "thread-1", botId: "bot-helper", isMain: true },
                { threadId: "thread-2", botId: "bot-helper", isMain: false },
              ],
            }),
          "needsYou.list": () => [],
          "threads.search": () => [
            {
              threadId: "thread-1",
              title: "Quarterly plan",
              updatedAt: 2,
              pinned: false,
              matches: [
                {
                  kind: "assistant",
                  text: "…the quarterly budget is approved…",
                  createdAt: 5,
                },
              ],
            },
          ],
        },
        sdk: {
          threads: {
            list: (async () => [
              {
                id: "thread-1",
                title: "Quarterly plan",
                status: "idle",
                updatedAt: 2,
                pinnedAt: null,
              },
              {
                id: "thread-2",
                title: "Hiring notes",
                status: "idle",
                updatedAt: 1,
                pinnedAt: null,
              },
            ]) as never,
          },
        },
      },
    );

    await slot.findByText("Quarterly plan");
    const search = slot.getByRole("textbox", { name: "Search conversations" });
    fireEvent.change(search, { target: { value: "budget" } });
    await waitFor(() =>
      expect(slot.getByText("…the quarterly budget is approved…")).toBeTruthy(),
    );
    expect(slot.queryByText("Hiring notes")).toBeNull();
  });

  it("searches Bots and shows OpenBot's no-Bots copy", async () => {
    setOpenBotSection("bots");
    const slot = renderSlot(
      app.threadLists[0]!,
      threadListProps(),
      {
        context: { projectId: "p1" },
        rpc: {
          snapshot: () => makeSnapshot({ bindings: [] }),
          "needsYou.list": () => [],
        },
      },
    );

    const toggle = await slot.findByRole("button", { name: "Search Bots" });
    fireEvent.click(toggle);
    const search = await slot.findByRole("textbox", { name: "Search Bots" });
    fireEvent.change(search, { target: { value: "zzz" } });
    await waitFor(() => expect(slot.getByText("No Bots or conversations match “zzz”.")).toBeTruthy());
  });
});

describe("Bot Mode settings", () => {
  it("saves the settings form payload", async () => {
    const slot = renderSlot(app.settingsSections[0]!, {}, {
      rpc: {
        snapshot: () => makeSnapshot({ bots: [] }),
        "needsYou.list": () => [],
        "agents.list": () => ACP_AGENTS,
        "settings.update": (input: unknown) => input,
      },
    });

    const hour = await slot.findByLabelText("Brief hour");
    fireEvent.change(hour, { target: { value: "9" } });
    fireEvent.click(slot.getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual({
        method: "settings.update",
        input: { ...SETTINGS, briefHour: 9 },
      }),
    );
  });
});

describe("OpenBot pages", () => {
  it("switches to the OpenBot sidebar and leaves the panel when Chats opens", async () => {
    const slot = renderSlot(app.navPanels[0]!, { subPath: "" }, {
      rpc: {
        snapshot: () => makeSnapshot({ bots: [] }),
        "needsYou.list": () => [],
      },
      sdk: {
        system: {
          uiPreferences: {
            list: (async () => CLASSIC_PREFS) as never,
            set: (async (args: { key: string; value: string; expectedRevision: number }) => ({
              key: args.key,
              revision: args.expectedRevision + 1,
              value: args.value,
            })) as never,
          },
        },
      },
    });

    await waitFor(() =>
      expect(slot.inspection.navigateCalls).toContainEqual(expect.objectContaining({ method: "toCompose" })),
    );
    expect(slot.inspection.sdkCalls).toContainEqual({
      method: "system.uiPreferences.set",
      args: [{ expectedRevision: 4, key: "sidebar.navigationProvider", value: "bot-mode/strip" }],
    });
    expect(slot.inspection.sdkCalls).toContainEqual({
      method: "system.uiPreferences.set",
      args: [{ expectedRevision: 81, key: "sidebar.threadListProvider", value: "bot-mode/panel" }],
    });
  });

  it("lists artifacts and opens a preview from the card", async () => {
    const summary = {
      id: "art_1",
      title: "Launch plan",
      kind: "document",
      visibility: "private",
      pinned: false,
      author: { kind: "person", id: null, name: "You" },
      source: { threadId: null, botId: null },
      currentVersion: 2,
      versionCount: 2,
      createdAt: 10,
      updatedAt: 20,
    };
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "artifacts" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "artifacts.list": () => ({ items: [summary], total: 1 }),
          "artifacts.get": () => ({
            artifact: summary,
            version: {
              artifactId: "art_1",
              version: 2,
              content: { markdown: "# Launch" },
              author: summary.author,
              note: null,
              restoredFrom: null,
              current: true,
              createdAt: 20,
            },
            versions: [
              {
                version: 2,
                author: summary.author,
                note: null,
                restoredFrom: null,
                current: true,
                createdAt: 20,
              },
            ],
            comments: [],
            grants: [],
          }),
        },
      },
    );
    expect(slot.getByRole("heading", { name: "Artifacts" })).toBeTruthy();
    const card = await slot.findByRole("button", { name: /Launch plan/ });
    fireEvent.click(card);
    const frame = (await slot.findByTitle("Launch plan preview")) as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toContain("/api/v1/plugins/bot-mode/http/artifacts/view?id=art_1&version=2");
    expect(frame.getAttribute("sandbox")).toBe("");
  });

  it("shows the artifacts empty state when there are none", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "artifacts" },
      { rpc: { snapshot: () => makeSnapshot(), "needsYou.list": () => [], "artifacts.list": () => ({ items: [], total: 0 }) } },
    );
    await slot.findByText("No artifacts yet");
    expect(slot.getByRole("heading", { name: "Artifacts" })).toBeTruthy();
  });

  const APP_ONE = {
    id: "app_docs",
    title: "Docs MCP",
    url: "https://docs.example.com/mcp",
    source: "custom",
    vendor: "docs.example.com",
    summary: "Internal docs",
    enabled: true,
    status: "connected",
    hasCredential: true,
    tools: [
      { name: "search_docs", ref: "app_docs/search_docs", description: "Search docs", effect: "read", destructive: false },
      { name: "delete_item", ref: "app_docs/delete_item", description: "Delete an item", effect: "write", destructive: true },
    ],
    skippedTools: [],
    botIds: [],
    toolsRefreshedAt: 100,
    lastError: null,
    createdAt: 10,
    updatedAt: 20,
  };

  it("lists templates and creates a Bot from one", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "bots" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "bots.templates": () => [
            {
              id: "plan-my-day",
              title: "Plan my day",
              role: "Daily planner",
              description: "Plans the day.",
              avatar: "sunrise",
              instructions: "Plan it.",
            },
          ],
          "bots.create": () => makeBot("bot_new", "Plan my day"),
        },
      },
    );
    await act(async () => {
      fireEvent.click(slot.getByRole("tab", { name: "Templates" }));
    });
    expect(await slot.findByText("Plans the day.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Use Plan my day template" }));
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({
          method: "bots.create",
          input: {
            name: "Plan my day",
            role: "Daily planner",
            instructions: "Plan it.",
            avatar: "sunrise",
          },
        }),
      ),
    );
  });

  it("pins a Bot and reveals archived Bots on request", async () => {
    const archived = makeBot("bot_old", "Old", { archived: true, order: 2 });
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "bots" },
      {
        rpc: {
          snapshot: () => makeSnapshot({ bots: [...BOTS, archived] }),
          "needsYou.list": () => [],
          "bots.update": (input: unknown) => makeBot("bot-helper", "Helper", input as Partial<Bot>),
        },
      },
    );
    const pin = await slot.findByRole("button", { name: "Pin Helper" });
    expect(slot.queryByText("Old")).toBeNull();
    await act(async () => {
      fireEvent.click(pin);
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "bots.update", input: { botId: "bot-helper", pinned: true } }),
      ),
    );
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Show archived (1)" }));
    });
    expect(slot.getByText("Old")).toBeTruthy();
  });

  it("shows a Bot's tabs for conversations and apps", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "bots/bot-helper" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "bots.conversations": () => ({
            botId: "bot-helper",
            mainThreadId: "thread-x",
            conversations: [
              { threadId: "thread-x", isMain: true, busy: false, status: "idle", title: "Week plan", archived: false },
            ],
          }),
          "apps.list": () => [{ ...APP_ONE, botIds: [] }],
          "apps.update": (input: unknown) => ({
            ...APP_ONE,
            botIds: (input as { botIds?: string[] }).botIds ?? [],
          }),
        },
      },
    );
    expect(await slot.findByRole("heading", { name: "Helper" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(slot.getByRole("tab", { name: "Conversations" }));
    });
    await act(async () => {
      fireEvent.click(await slot.findByRole("button", { name: "Open conversation Week plan" }));
    });
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toThread",
      threadId: "thread-x",
    });
    await act(async () => {
      fireEvent.click(slot.getByRole("tab", { name: "Apps" }));
    });
    const checkbox = await slot.findByRole("checkbox", { name: "Use Docs MCP with Helper" });
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    await act(async () => {
      fireEvent.click(checkbox);
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({
          method: "apps.update",
          input: { appId: "app_docs", botIds: ["bot-helper"] },
        }),
      ),
    );
  });

  it("moves a Bot's conversation to another Bot", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "bots/bot-helper" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "bots.conversations": () => ({
            botId: "bot-helper",
            mainThreadId: "thread-x",
            conversations: [
              { threadId: "thread-x", isMain: true, busy: false, status: "idle", title: "Week plan", archived: false },
            ],
          }),
          "threads.move": () => ({ threadId: "thread-x", botId: "bot-chief", isMain: false }),
        },
      },
    );
    expect(await slot.findByRole("heading", { name: "Helper" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(slot.getByRole("tab", { name: "Conversations" }));
    });
    await act(async () => {
      fireEvent.click(await slot.findByRole("button", { name: "Move conversation Week plan" }));
    });
    await act(async () => {
      fireEvent.change(slot.getByLabelText("Bot"), { target: { value: "bot-chief" } });
    });
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Move conversation" }));
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "threads.move", input: { threadId: "thread-x", botId: "bot-chief" } }),
      ),
    );
  });

  it("shows a Bot's approval requests and activity feed", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "bots/bot-helper" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [
            { ...makeNeedsYou("need_9", "bot-helper", "Send the report"), kind: "approval", urgency: "now" },
            makeNeedsYou("need_10", "bot-helper", "Pick a vendor"),
          ],
          "needsYou.resolve": (input: unknown) => ({
            item: { ...makeNeedsYou("need_9", "bot-helper", "Send the report"), kind: "approval", status: (input as { status: string }).status },
          }),
          "activity.list": () => ({
            items: [
              {
                id: "art:art_1:1",
                kind: "artifact",
                at: 2000,
                botId: "bot-helper",
                botName: "Helper",
                title: "Made Week plan",
                detail: "document · version 1",
                threadId: "thread-x",
              },
            ],
          }),
        },
      },
    );
    expect(await slot.findByRole("heading", { name: "Helper" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(slot.getByRole("tab", { name: "Approvals" }));
    });
    await slot.findByText("Send the report");
    expect(slot.queryByText("Pick a vendor")).toBeNull();
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Deny" }));
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "needsYou.resolve", input: { id: "need_9", status: "dismissed" } }),
      ),
    );

    await act(async () => {
      fireEvent.click(slot.getByRole("tab", { name: "Activity" }));
    });
    await slot.findByText("Made Week plan");
    expect(slot.getByText("Artifact")).toBeTruthy();
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Open conversation" }));
    });
    expect(slot.inspection.navigateCalls).toContainEqual({ method: "toThread", threadId: "thread-x" });
  });

  it("lists apps and turns one off", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "apps" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "apps.list": () => [APP_ONE],
          "apps.update": (input: unknown) => ({
            ...APP_ONE,
            ...(input as { enabled?: boolean }),
            status: (input as { enabled?: boolean }).enabled === false ? "not-connected" : "connected",
          }),
        },
      },
    );
    expect(slot.getByRole("heading", { name: "Apps" })).toBeTruthy();
    expect(await slot.findByText("Docs MCP")).toBeTruthy();
    expect(slot.getByText("Connected")).toBeTruthy();
    expect(slot.getByText("search_docs")).toBeTruthy();
    await act(async () => {
      fireEvent.click(slot.getByRole("button", { name: "Turn off Docs MCP" }));
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "apps.update", input: { appId: "app_docs", enabled: false } }),
      ),
    );
    expect(await slot.findByText("Off")).toBeTruthy();
  });

  it("adds an app from the dialog", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "apps" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "apps.list": () => [],
          "apps.create": () => APP_ONE,
        },
      },
    );
    await slot.findByText("No apps yet");
    await act(async () => {
      fireEvent.click(slot.getAllByRole("button", { name: "Add app" })[0]!);
    });
    await act(async () => {
      fireEvent.change(slot.getByLabelText("App name"), { target: { value: "Docs MCP" } });
      fireEvent.change(slot.getByLabelText("Server address"), {
        target: { value: "https://docs.example.com/mcp" },
      });
    });
    const buttons = slot.getAllByRole("button", { name: "Add app" });
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1]!);
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({
          method: "apps.create",
          input: { title: "Docs MCP", url: "https://docs.example.com/mcp" },
        }),
      ),
    );
  });

  it("shows the apps empty state when there are none", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "apps" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "apps.list": () => [],
        },
      },
    );
    await slot.findByText("No apps yet");
    expect(slot.getByRole("heading", { name: "Apps" })).toBeTruthy();
  });

  it("starts a bound conversation for a Bot through threads.start", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "new/bot-helper" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "threads.start": (input: unknown) => ({ threadId: `thread-for-${(input as { botId: string }).botId}` }),
        },
      },
    );

    const submit = await slot.findByTestId("bb-new-thread-composer-submit");
    await act(async () => {
      fireEvent.click(submit);
    });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({
          method: "threads.start",
          input: expect.objectContaining({ botId: "bot-helper", makeMain: true }),
        }),
      ),
    );
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "toThread",
      threadId: "thread-for-bot-helper",
    });
  });

  const CHIEF_STATE = {
    botId: "bot-chief",
    paused: false,
    intervalHours: 4,
    briefEnabled: true,
    briefHour: 8,
    briefDays: "weekdays",
    lastLookAt: 1000,
    nextLookAt: 1000 + 4 * 3_600_000,
    coverage: [{ botId: "bot-helper", covered: true, route: "direct" }],
    apps: [{ appId: "app_docs", title: "Docs MCP", enabled: true }],
    instructions: "Keep it short.",
    instructionVersion: 2,
    instructionVersions: [
      { version: 1, text: "Default instructions.", createdAt: 10, note: "Default" },
      { version: 2, text: "Keep it short.", createdAt: 20, note: "Edited" },
    ],
  };

  const CHIEF_RPC = {
    "chief.state": () => CHIEF_STATE,
    "chief.looks.list": () => [],
    "chief.heldBack.list": () => [
      { id: "held_1", botId: "bot-helper", kind: "decision", title: "Pick a vendor", detail: "Quotes ready.", createdAt: 30, raised: false },
    ],
    "chief.tasks.list": () => ({ needsYou: [], beingHandled: [], doneToday: [] }),
    "chief.made.list": () => ({ items: [] }),
  };

  it("shows what needs you and resolves a Now item", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "chief-of-staff" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [{ ...makeNeedsYou("need_1", "bot-helper", "Approve the invoice"), urgency: "now" }],
          "needsYou.resolve": (input: unknown) => ({
            item: { ...makeNeedsYou("need_1", "bot-helper", "Approve the invoice"), status: (input as { status: string }).status },
          }),
          ...CHIEF_RPC,
        },
      },
    );
    await slot.findByText("Approve the invoice");
    expect(slot.getByText("Now")).toBeTruthy();
    fireEvent.click(slot.getByRole("button", { name: "Resolve" }));
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "needsYou.resolve", input: { id: "need_1", status: "resolved" } }),
      ),
    );
  });

  it("changes coverage, raises held-back items and saves instructions in settings", async () => {
    const slot = renderSlot(
      app.navPanels[0]!,
      { subPath: "chief-of-staff" },
      {
        rpc: {
          snapshot: () => makeSnapshot(),
          "needsYou.list": () => [],
          "chief.coverage.set": (input: unknown) => ({
            ...CHIEF_STATE,
            coverage: (input as { bots: unknown[] }).bots,
          }),
          "chief.heldBack.raise": () => makeNeedsYou("need_2", "bot-helper", "Pick a vendor"),
          "chief.instructions.save": (input: unknown) => ({
            ...CHIEF_STATE,
            instructions: (input as { text: string }).text,
            instructionVersion: 3,
          }),
          ...CHIEF_RPC,
        },
      },
    );
    fireEvent.click(await slot.findByRole("tab", { name: "Settings" }));
    const route = await slot.findByLabelText("Route for Helper");
    fireEvent.change(route, { target: { value: "chief" } });
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({
          method: "chief.coverage.set",
          input: { bots: [{ botId: "bot-helper", covered: true, route: "chief" }] },
        }),
      ),
    );

    fireEvent.click(slot.getByRole("tab", { name: "What it closed" }));
    fireEvent.click(await slot.findByRole("button", { name: "Raise anyway" }));
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "chief.heldBack.raise", input: { itemId: "held_1" } }),
      ),
    );

    fireEvent.click(slot.getByRole("tab", { name: "How it works" }));
    const area = await slot.findByLabelText("Chief of Staff instructions");
    fireEvent.change(area, { target: { value: "Only the numbers." } });
    fireEvent.click(slot.getByRole("button", { name: "Save instructions" }));
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual(
        expect.objectContaining({ method: "chief.instructions.save", input: { text: "Only the numbers." } }),
      ),
    );
  });

  it("asks which Bot a new conversation is with when no Bot is picked", async () => {
    const slot = renderSlot(app.navPanels[0]!, { subPath: "new" }, { rpc: { snapshot: () => makeSnapshot(), "needsYou.list": () => [] } });
    expect(await slot.findByRole("heading", { name: "New conversation" })).toBeTruthy();
    expect(slot.getByRole("button", { name: /Helper/ })).toBeTruthy();
  });
});
