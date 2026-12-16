import type { BbPluginApi, NewThreadRequest, PluginAgentToolContext } from "@get-bb/plugin-sdk";
import {
  createFakePluginHost,
  makeMessageDispatchHookContext,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
  type FakePluginHost,
} from "@get-bb/plugin-sdk/testing";
import plugin from "../server";
import type { Bot } from "../contract";

// Tests run with Basic Memory disabled so plugin startup never shells out to bm.
process.env.BOT_MODE_BM_DISABLED = "1";

export const PLUGIN_ID = "bot-mode";
export const PERSONAL_ID = "personal";

export function newThreadRequest(projectId = PERSONAL_ID): NewThreadRequest {
  return {
    projectId,
    providerId: "pi",
    model: "test",
    reasoningLevel: "high",
    permissionMode: "accept-edits",
    executionInputSources: {
      providerId: "explicit",
      model: "explicit",
      reasoningLevel: "explicit",
      permissionMode: "explicit",
    },
    environment:
      projectId === PERSONAL_ID
        ? { type: "host", hostId: "host-home", workspace: { type: "personal" } }
        : { type: "project-default" },
    input: [{ type: "text", text: "Hello bot", mentions: [] }],
  };
}

type Thread = ReturnType<typeof makeThreadResponse>;
type TimelineRows = unknown[];

const hosts: FakePluginHost[] = [];

export async function disposeBackends(): Promise<void> {
  for (const host of hosts.splice(0)) {
    await host.harness.lifecycle.dispose();
  }
}

export async function backend(
  options: { failSend?: boolean; existingThreads?: Array<Partial<Thread>> } = {},
) {
  const threads = new Map<string, Thread>();
  const sends: Array<Record<string, unknown>> = [];
  const spawns: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const running = new Set<string>();
  const timelineRows = new Map<string, TimelineRows>();
  const outputs = new Map<string, string>();
  let sequence = 0;
  let failSend = options.failSend ?? false;
  let failSpawn = false;
  let nextDelivery: "sent" | "queued" = "sent";
  let failAcpModels: string | null = null;
  type FakeAcpAgent = { id: string; displayName: string; enabled: boolean; available: boolean; pluginId: string };
  const acpAgents: FakeAcpAgent[] = [
    { id: "acp-hermes-agent", displayName: "Hermes Agent", enabled: true, available: true, pluginId: "provider-acp" },
    { id: "acp-fx", displayName: "fx", enabled: true, available: true, pluginId: "provider-acp" },
  ];
  const acpModels: Record<string, string[]> = {
    "acp-hermes-agent": ["hermes-default", "hermes-fast"],
    "acp-fx": ["fx-default"],
  };
  const catalogEntries = () => [
    ...acpAgents.map((agent) => ({
      id: agent.id,
      displayName: agent.displayName,
      enabled: agent.enabled,
      available: agent.available,
      pluginId: agent.pluginId,
      pluginEnabled: true,
      pluginName: "ACP Agents",
      logoUrl: null,
      info: { family: "acp" },
    })),
    {
      id: "pi",
      displayName: "Pi",
      enabled: true,
      available: true,
      pluginId: "provider-pi",
      pluginEnabled: true,
      pluginName: "Pi",
      logoUrl: null,
      info: { family: "pi" },
    },
  ];

  const host: FakePluginHost = createFakePluginHost({
    pluginId: PLUGIN_ID,
    agentSkillIds: ["bot-mode"],
    sdk: {
      threads: {
        list: async (args) => {
          let values = [...threads.values()];
          if (args.threadIds) {
            const ids = args.threadIds;
            values = values.filter((thread) => ids.includes(thread.id));
          }
          if (args.originPluginId) {
            values = values.filter((thread) => thread.originPluginId === args.originPluginId);
          }
          if (!args.includeHidden) values = values.filter((thread) => thread.visibility !== "hidden");
          if (args.archived === false) values = values.filter((thread) => !thread.archivedAt);
          const offset = args.offset ?? 0;
          return values.slice(offset, offset + args.limit);
        },
        update: async (args) => {
          const found = threads.get(args.threadId);
          if (!found) throw new Error(`Thread missing: ${args.threadId}`);
          const { threadId: _threadId, ...changes } = args;
          Object.assign(found, changes);
          updates.push(args as unknown as Record<string, unknown>);
          return found;
        },
        listRunning: async () => [...running].map((id) => ({ id })),
        get: async ({ threadId }: { threadId: string }) => {
          const found = threads.get(threadId);
          if (!found) throw new Error(`Thread missing: ${threadId}`);
          return found;
        },
        send: async (args) => {
          if (failSend) throw new Error("host rejected send");
          sends.push(args as unknown as Record<string, unknown>);
          if (nextDelivery === "queued") {
            return {
              ok: true,
              delivery: "queued" as const,
              queuedMessage: { id: `queued-${sends.length}`, waitingOn: { kind: "turn" } },
            };
          }
          return { ok: true, delivery: "sent" as const, messageSequence: sends.length };
        },
        spawn: async (args) => {
          if (failSpawn) throw new Error("spawn failed");
          const projectId = args.projectId ?? PERSONAL_ID;
          const created = makeThreadResponse({
            id: `thread-${++sequence}`,
            projectId,
            originPluginId: PLUGIN_ID,
            parentThreadId: args.parentThreadId ?? null,
            sourceThreadId: args.sourceThreadId ?? null,
            createdAt: Date.now(),
            status: "pending",
          });
          threads.set(created.id, created);
          spawns.push(args as unknown as Record<string, unknown>);
          // The fake host holds thread events emitted while spawn is in flight until the
          // call settles; schedule delivery instead of awaiting inside spawn to avoid a deadlock.
          queueMicrotask(() => {
            void host.harness.behavior.emitThreadEvent("thread.created", { thread: created });
          });
          const blocks = "input" in args && Array.isArray(args.input) ? args.input : [];
          await host.harness.inspection.registrations.hooks["message.dispatch"]?.(
            makeMessageDispatchHookContext({
              thread: created,
              project: { id: projectId },
              input: { blocks, text: "" },
              originPluginId: PLUGIN_ID,
              origin: "plugin",
            }),
          );
          return created;
        },
        timeline: async ({ threadId }: { threadId: string }) => ({
          rows: timelineRows.get(threadId) ?? [],
        }),
        output: async ({ threadId }: { threadId: string }) => ({
          output: outputs.get(threadId) ?? "",
        }),
      },
      providers: {
        catalog: async () => catalogEntries(),
        setEnabled: async ({ providerId, enabled }: { providerId: string; enabled: boolean }) => {
          const found = acpAgents.find((agent) => agent.id === providerId);
          if (!found) throw new Error(`Provider not found: ${providerId}`);
          found.enabled = enabled;
          return catalogEntries();
        },
        models: async ({ providerId }: { providerId?: string } = {}) => {
          const ids = providerId ? (acpModels[providerId] ?? []) : [];
          return {
            modelLoadError: failAcpModels ? { code: "auth_required", detail: failAcpModels, providerId: providerId ?? "" } : null,
            permissionCeiling: "full",
            providers: [],
            models: ids.map((model, index) => ({
              defaultReasoningEffort: "medium",
              description: model,
              displayName: model,
              id: model,
              isDefault: index === 0,
              model,
              reasoningDiscovery: "known",
              supportedReasoningEfforts: [],
            })),
          };
        },
      },
    },
  });
  hosts.push(host);
  for (const seed of options.existingThreads ?? []) {
    const thread = makeThreadResponse({
      projectId: PERSONAL_ID,
      originPluginId: PLUGIN_ID,
      parentThreadId: null,
      sourceThreadId: null,
      ...seed,
    });
    threads.set(thread.id, thread);
  }
  await plugin(host.bb);

  function addThread(
    id: string,
    overrides: Partial<Thread> & { parentThreadId?: string | null; sourceThreadId?: string | null } = {},
  ): Thread {
    const thread = makeThreadResponse({
      id,
      projectId: PERSONAL_ID,
      title: `Thread ${id}`,
      parentThreadId: null,
      sourceThreadId: null,
      ...overrides,
    });
    threads.set(id, thread);
    return thread;
  }

  return {
    host,
    threads,
    sends,
    spawns,
    updates,
    running,
    timelineRows,
    outputs,
    addThread,
    get bb(): BbPluginApi {
      return host.bb;
    },
    get harness() {
      return host.harness;
    },
    setFailSend(value: boolean) {
      failSend = value;
    },
    setFailSpawn(value: boolean) {
      failSpawn = value;
    },
    setNextDelivery(value: "sent" | "queued") {
      nextDelivery = value;
    },
    acpAgents,
    failAcpModels(message: string | null) {
      failAcpModels = message;
    },
    async rpc(method: string, input?: unknown): Promise<unknown> {
      return host.harness.behavior.callRpc(method, input);
    },
    async cli(argv: string[], ctx?: { threadId?: string; cwd?: string }): Promise<{ exitCode: number; stdout: string; stderr: string }> {
      const result = await host.harness.behavior.runCli(argv, ctx);
      return { exitCode: result.exitCode, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
    },
    async tool(name: string, input: unknown, ctx?: Partial<PluginAgentToolContext>) {
      return host.harness.behavior.callAgentTool(name, input, ctx);
    },
    async configure(thread: { id: string; parentThreadId?: string | null; sourceThreadId?: string | null }) {
      return host.harness.behavior.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({
          thread: {
            id: thread.id,
            parentThreadId: thread.parentThreadId ?? null,
            sourceThreadId: thread.sourceThreadId ?? null,
          },
        }),
      );
    },
    async createBot(input: Record<string, unknown> = {}): Promise<Bot> {
      return (await host.harness.behavior.callRpc("bots.create", {
        name: "Worker",
        role: "Researcher",
        instructions: "You are Worker.",
        ...input,
      })) as Bot;
    },
    async bind(threadId: string, botId: string, isMain?: boolean): Promise<void> {
      await host.harness.behavior.callRpc("threads.bind", { threadId, botId, ...(isMain === undefined ? {} : { isMain }) });
    },
    async needsYou(input: Record<string, unknown>): Promise<{ id: string; status: string; title: string }> {
      return (await host.harness.behavior.callRpc("needsYou.add", {
        kind: "decision",
        title: "Choose",
        detail: "",
        ...input,
      })) as { id: string; status: string; title: string };
    },
  };
}
