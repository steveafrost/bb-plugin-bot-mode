import { randomUUID } from "node:crypto";
import type { BbPluginApi, NewThreadRequest } from "@get-bb/plugin-sdk";
import {
  MESSAGE_MAX_CHARS,
  type AcpAgent,
  type ActivityItem,
  type ActivityKind,
  type ActivityListInput,
  type ActivityListOutput,
  type Bot,
  type BotCreateInput,
  type ConversationSearchMatch,
  type ConversationSearchResult,
  type BotMessage,
  type BotMessageKind,
  type BotMessageStatus,
  type BotModeSettings,
  type BotUpdateInput,
  type ChiefAppEntry,
  type ChiefCoverageEntry,
  type ChiefHeldBackItem,
  type ChiefInstructionVersion,
  type ChiefLook,
  type ChiefLookTrigger,
  type ChiefMadeOutput,
  type ChiefRoute,
  type ChiefScheduleUpdateInput,
  type ChiefState,
  type ChiefTaskInFlight,
  type ChiefTasks,
  type MemoryCreateInput,
  type MemoryImportInput,
  type MemoryItem,
  type MemoryListInput,
  type MemoryProject,
  type MemorySource,
  type MemorySourceAddInput,
  type MemoryStatus,
  type MemoryUpdateInput,
  type NeedsYouAddInput,
  type NeedsYouItem,
  type NeedsYouStatus,
  type Proactivity,
  type PromptPreview,
  type ResolveNeedsYouResult,
  type Review,
  type Routine,
  type RoutineCreateInput,
  type RoutineRun,
  type RoutineUpdateInput,
  type ReviewRecordResult,
  type ReviewsRecordInput,
  type SkillCreateInput,
  type SkillItem,
  type SkillListInput,
  type SkillStatus,
  type SkillUpdateInput,
  type ThreadBinding,
  type ThreadMoveInput,
  routineLastStatusSchema,
  routineRunSchema,
  routineSchema,
  chiefInstructionVersionSchema,
  chiefLookSchema,
  chiefHeldBackItemSchema,
} from "../contract";
import { BOT_MODE_CHANGED_CHANNEL } from "./realtime";
import {
  DEFAULT_CHIEF_INSTRUCTIONS,
  agentConfigurationFor,
  botInstructions,
  frameBotMessage,
  toolGuidanceForBot,
} from "./bot-instructions";
import {
  MEMORY_IMPORT_PROMPT,
  createMemoryStore,
  type MemoryStore,
} from "./memory";
import { createSkillStore, skillSlugFromTitle, type SkillStore } from "./skills";
import { createArtifactStore } from "./artifact-store";
import { createArtifactService } from "./artifacts";
import { createAppsForDb, type AppService } from "./apps";
import { BOT_TEMPLATES } from "./bot-templates";
import {
  briefDayMatches,
  nextCronRun,
  parseCron,
  validateTimezone,
  zonedDateKey,
  zonedDateTimeParts,
} from "./routines";
import type { BotStore, ThreadLink } from "./store";

export const START_MARKER = /^\[bb-bot-start:([a-f0-9-]{36})\]/;
const READ_OUTPUT_TAIL_CHARS = 4000;
const READ_ROW_TEXT_CHARS = 2000;
const READ_ROW_DETAIL_CHARS = 1000;
const READ_MAX_ROW_SCAN = 2000;

export interface ConversationSummary {
  threadId: string;
  isMain: boolean;
  busy: boolean;
  status: string | null;
  title: string | null;
  archived: boolean;
}

export interface BotSummary {
  id: string;
  name: string;
  role: string;
  isChief: boolean;
  archived: boolean;
  mainThreadId: string | null;
  conversations: ConversationSummary[];
}

export interface SendBotMessageResult {
  message: BotMessage;
  botId: string;
  threadId: string;
  delivery: "sent" | "queued";
  queuedMessageId?: string;
  waitingOn?: unknown;
}

export interface ReadThreadResult {
  thread: {
    id: string;
    title: string | null;
    status: string;
    projectId: string;
    parentThreadId: string | null;
    sourceThreadId: string | null;
    archivedAt: number | null;
    deletedAt: number | null;
  };
  limit: number;
  rowCount: number;
  rows: Record<string, unknown>[];
  output: string;
  outputTruncated: boolean;
}

export interface SendBotMessageInput {
  recipient: string;
  message: string;
  threadId?: string;
  fromBotId?: string | null;
  fromThreadId?: string | null;
}

export interface RecordReviewInput extends Omit<ReviewsRecordInput, "notifyWorker"> {
  reviewerBotId: string;
  reviewerThreadId?: string | null;
  notifyWorker?: boolean;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function summarizeTimelineRow(row: Record<string, unknown>): Record<string, unknown> | null {
  switch (row.kind) {
    case "conversation":
      return {
        kind: "conversation",
        id: typeof row.id === "string" ? row.id : undefined,
        role: row.role === "assistant" ? "assistant" : "user",
        text: truncate(typeof row.text === "string" ? row.text : "", READ_ROW_TEXT_CHARS),
        createdAt: typeof row.createdAt === "number" ? row.createdAt : null,
        ...(typeof row.senderThreadId === "string" && row.senderThreadId.length > 0
          ? { senderThreadId: row.senderThreadId }
          : {}),
      };
    case "system":
      return {
        kind: "system",
        id: typeof row.id === "string" ? row.id : undefined,
        title: typeof row.title === "string" ? truncate(row.title, 300) : "",
        detail: typeof row.detail === "string" ? truncate(row.detail, READ_ROW_DETAIL_CHARS) : null,
        status: typeof row.status === "string" ? row.status : null,
        systemKind: typeof row.systemKind === "string" ? row.systemKind : null,
        createdAt: typeof row.createdAt === "number" ? row.createdAt : null,
      };
    case "turn":
      return {
        kind: "turn",
        id: typeof row.id === "string" ? row.id : undefined,
        status: typeof row.status === "string" ? row.status : null,
        summaryCount: typeof row.summaryCount === "number" ? row.summaryCount : null,
        createdAt: typeof row.createdAt === "number" ? row.createdAt : null,
      };
    default:
      return null;
  }
}

function collectTimelineRows(rows: unknown[], out: Record<string, unknown>[], depth = 0): void {
  if (depth > 6) return;
  for (const candidate of rows) {
    if (out.length >= READ_MAX_ROW_SCAN) return;
    if (!candidate || typeof candidate !== "object") continue;
    const row = candidate as Record<string, unknown>;
    if (row.kind === "turn" && Array.isArray(row.children) && row.children.length > 0) {
      collectTimelineRows(row.children, out, depth + 1);
      continue;
    }
    const summary = summarizeTimelineRow(row);
    if (summary) out.push(summary);
  }
}

const SEARCH_MAX_THREADS = 200;
const SEARCH_MATCHES_PER_THREAD = 3;
const SEARCH_SNIPPET_RADIUS = 60;

function collectConversationTexts(
  rows: unknown[],
  out: Array<{ role: "user" | "assistant"; text: string; createdAt: number | null }>,
  depth = 0,
): void {
  if (depth > 6 || out.length >= 2000) return;
  for (const candidate of rows) {
    if (out.length >= 2000) return;
    if (!candidate || typeof candidate !== "object") continue;
    const row = candidate as Record<string, unknown>;
    if (row.kind === "turn" && Array.isArray(row.children) && row.children.length > 0) {
      collectConversationTexts(row.children, out, depth + 1);
      continue;
    }
    if (row.kind !== "conversation" || typeof row.text !== "string") continue;
    out.push({
      role: row.role === "assistant" ? "assistant" : "user",
      text: row.text,
      createdAt: typeof row.createdAt === "number" ? row.createdAt : null,
    });
  }
}

function searchSnippet(text: string, needle: string): string {
  const lower = text.toLowerCase();
  const index = lower.indexOf(needle);
  if (index === -1) return "";
  const start = Math.max(0, index - SEARCH_SNIPPET_RADIUS);
  const end = Math.min(text.length, index + needle.length + SEARCH_SNIPPET_RADIUS);
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
}

function resolveRecipient(store: BotStore, selector: string): Bot {
  const key = selector.trim();
  const byId = store.getBot(key);
  if (byId) return byId;
  const matches = store.listBots().filter((bot) => bot.name === key);
  if (matches.length === 0) {
    throw new Error(`Bot not found: "${key}". Use bot_mode_list_bots or "bb bot-mode list" to see exact bot ids and names.`);
  }
  if (matches.length > 1) {
    throw new Error(
      `Multiple bots are named "${key}" (${matches.map((bot) => bot.id).join(", ")}). Use the bot id instead.`,
    );
  }
  return matches[0];
}

function reviewNotificationBody(reviewer: Bot, worker: Bot, review: Review, notes: string): string {
  const maxNotes = Math.max(0, MESSAGE_MAX_CHARS - 600);
  const clippedNotes = notes.length > maxNotes ? `${notes.slice(0, Math.max(0, maxNotes - 1))}…` : notes;
  return [
    `QA review from ${reviewer.name} (${reviewer.id}) for ${worker.name} (${worker.id}) on conversation ${review.threadId}.`,
    `Review id: ${review.id}`,
    `Verdict: ${review.verdict}`,
    `Notes: ${clippedNotes.trim().length > 0 ? clippedNotes : "(no notes)"}`,
  ].join("\n");
}

export interface BotModeServiceOptions {
  memory?: MemoryStore;
  skills?: SkillStore;
  apps?: AppService;
}

const MEMORY_REFRESH_SOURCE_MS = 15 * 60 * 1000;
const MEMORY_PROMPT_MAX_FACTS = 100;
const MEMORY_PROMPT_MAX_CHARS = 32_000;

export function createBotModeService(bb: BbPluginApi, store: BotStore, options: BotModeServiceOptions = {}) {
  const artifacts = createArtifactService(createArtifactStore(store.db));
  const apps = options.apps ?? createAppsForDb(store.db);
  const memory = options.memory ?? createMemoryStore();
  const skills = options.skills ?? createSkillStore();
  let memoryCache: MemoryItem[] = [];
  let skillCache: SkillItem[] = [];
  const SKILL_PROMPT_MAX_SKILLS = 20;
  const SKILL_PROMPT_MAX_CHARS = 40_000;

  const publish = (): void => {
    bb.realtime.publish(BOT_MODE_CHANGED_CHANNEL, { updatedAt: Date.now() });
  };

  function ensureChief(): Bot {
    return store.ensureChief();
  }

  function listBots(): Bot[] {
    ensureChief();
    return store.listBots();
  }

  function getBot(botId: string): Bot {
    return store.requireBot(botId);
  }

  function createBot(input: BotCreateInput): Bot {
    ensureChief();
    const bot = store.createBot(input);
    publish();
    return bot;
  }

  function updateBot(input: BotUpdateInput): Bot {
    const { botId, ...patch } = input;
    const bot = store.updateBot(botId, patch);
    publish();
    return bot;
  }

  function listBotTemplates() {
    return BOT_TEMPLATES;
  }

  function duplicateBot(botId: string, name?: string): Bot {
    const original = store.requireBot(botId);
    const copy = store.createBot({
      name: (name?.trim() || `${original.name} copy`).slice(0, 120),
      role: original.role,
      instructions: original.instructions,
      avatar: original.avatar,
      memory: original.memory,
      agentProviderId: original.agentProviderId,
      agentModel: original.agentModel,
      pinned: false,
    });
    publish();
    return copy;
  }

  async function getBotConversations(botId: string) {
    store.requireBot(botId);
    const { bots } = await listBotsWithConversations();
    const summary = bots.find((bot) => bot.id === botId);
    return {
      botId,
      mainThreadId: summary?.mainThreadId ?? null,
      conversations: summary?.conversations ?? [],
    };
  }

  function removeBot(botId: string): { ok: true; botId: string; unboundThreadIds: string[] } {
    const { unboundThreadIds } = store.removeBot(botId);
    publish();
    return { ok: true, botId, unboundThreadIds };
  }

  function getSnapshot() {
    const bots = listBots();
    const proactivity: Record<string, Proactivity> = {};
    for (const bot of bots) proactivity[bot.id] = store.getProactivity(bot.id);
    return {
      bots,
      bindings: store.bindings(),
      needsYouOpenCount: store.openNeedsCount(),
      settings: store.getSettings(),
      proactivity,
      routines: listRoutines(),
      chiefId: bots.find((bot) => bot.isChief)?.id ?? null,
    };
  }

  function bindThread(input: { threadId: string; botId: string; isMain?: boolean }): ThreadBinding {
    const bot = store.requireBot(input.botId);
    if (bot.archived) {
      throw new Error(`Bot "${bot.name}" is archived. Restore it before binding conversations.`);
    }
    const binding = store.bind(input.threadId, input.botId, input.isMain === undefined ? {} : { isMain: input.isMain });
    publish();
    return binding;
  }

  function moveConversation(input: ThreadMoveInput): ThreadBinding {
    const target = store.requireBot(input.botId);
    if (target.archived) {
      throw new Error(`Bot "${target.name}" is archived. Restore it before moving conversations.`);
    }
    const existing = store.binding(input.threadId);
    if (existing && existing.botId === target.id) return existing;
    const moved = store.bind(input.threadId, target.id, {});
    if (existing?.isMain) {
      const remaining = store.bindingsForBot(existing.botId);
      if (remaining.length > 0 && !remaining.some((row) => row.isMain)) {
        store.setMain(remaining[0]!.threadId);
      }
    }
    publish();
    return moved;
  }

  function unbindThread(threadId: string): { ok: true; removed: boolean } {
    const removed = store.unbind(threadId);
    if (removed) publish();
    return { ok: true, removed };
  }

  function setMainThread(threadId: string): ThreadBinding {
    const binding = store.setMain(threadId);
    publish();
    return binding;
  }

  function forgetThread(threadId: string): void {
    if (store.unbind(threadId)) publish();
  }

  /**
   * Resolve a thread's owning bot: an explicit binding wins, otherwise walk
   * parent/source ancestry. The cache is read first and filled from live thread
   * metadata when possible, so callers can resolve threads created before the
   * plugin learned about their ancestry.
   */
  async function resolveOwner(threadId: string, contextEdges?: ThreadLink): Promise<string | null> {
    const direct = store.owner(threadId);
    if (direct && store.getBot(direct)) return direct;
    const cached = store.cachedOwner(threadId, contextEdges);
    if (cached) return cached;

    const queue: Array<{ threadId: string; edges?: ThreadLink }> = [{ threadId, edges: contextEdges }];
    const seen = new Set<string>([threadId]);
    let visited = 0;
    while (queue.length > 0 && visited < 256) {
      const current = queue.shift()!;
      visited += 1;
      const ownerId = store.owner(current.threadId);
      if (ownerId && store.getBot(ownerId)) return ownerId;
      let link: ThreadLink | undefined = store.getLink(current.threadId);
      if (current.edges) {
        if (!link) {
          link = current.edges;
          store.rememberLink(current.threadId, link.parentThreadId, link.sourceThreadId);
        } else if (
          link.parentThreadId !== current.edges.parentThreadId ||
          link.sourceThreadId !== current.edges.sourceThreadId
        ) {
          link = {
            parentThreadId: link.parentThreadId ?? current.edges.parentThreadId,
            sourceThreadId: link.sourceThreadId ?? current.edges.sourceThreadId,
          };
          store.rememberLink(current.threadId, link.parentThreadId, link.sourceThreadId);
        }
      }
      if (!link) {
        try {
          const thread = await bb.sdk.threads.get({ threadId: current.threadId });
          link = {
            parentThreadId: thread.parentThreadId ?? null,
            sourceThreadId: thread.sourceThreadId ?? null,
          };
          store.rememberLink(current.threadId, link.parentThreadId, link.sourceThreadId);
        } catch {
          link = undefined;
        }
      }
      if (!link) continue;
      for (const ancestor of [link.parentThreadId, link.sourceThreadId]) {
        if (ancestor && !seen.has(ancestor)) {
          seen.add(ancestor);
          queue.push({ threadId: ancestor });
        }
      }
    }
    return null;
  }

  function rememberLink(thread: { id: string; parentThreadId?: string | null; sourceThreadId?: string | null }): void {
    const link = {
      parentThreadId: thread.parentThreadId ?? null,
      sourceThreadId: thread.sourceThreadId ?? null,
    };
    const existing = store.getLink(thread.id);
    if (
      !existing ||
      existing.parentThreadId !== link.parentThreadId ||
      existing.sourceThreadId !== link.sourceThreadId
    ) {
      store.rememberLink(thread.id, link.parentThreadId, link.sourceThreadId);
    }
  }

  function titleFromRequest(request: NewThreadRequest): string | null {
    const block = request.input.find((part) => part.type === "text" && part.visibility !== "agent-only");
    if (!block || block.type !== "text") return null;
    const text = block.text.replace(/\s+/g, " ").trim();
    if (!text) return null;
    return text.length > 80 ? `${text.slice(0, 79)}…` : text;
  }

  function isAcpCatalogEntry(entry: { id: string; pluginId?: string; info?: { family?: string } | null }): boolean {
    return entry.pluginId === "provider-acp" || entry.info?.family === "acp" || entry.id.startsWith("acp-");
  }

  async function listAcpAgents(): Promise<AcpAgent[]> {
    const entries = await bb.sdk.providers.catalog();
    return entries.filter((entry) => isAcpCatalogEntry(entry)).map((entry) => ({
      id: entry.id,
      displayName: entry.displayName,
      enabled: entry.enabled,
      available: entry.available,
    }));
  }

  async function setAcpAgentEnabled(input: { providerId: string; enabled: boolean }): Promise<AcpAgent[]> {
    const current = await listAcpAgents();
    if (!current.some((agent) => agent.id === input.providerId)) {
      throw new Error(`ACP agent not found: ${input.providerId}`);
    }
    const entries = await bb.sdk.providers.setEnabled({
      providerId: input.providerId,
      enabled: input.enabled,
    });
    publish();
    return entries.filter((entry) => isAcpCatalogEntry(entry)).map((entry) => ({
      id: entry.id,
      displayName: entry.displayName,
      enabled: entry.enabled,
      available: entry.available,
    }));
  }

  async function resolveStartAgent(bot: Bot): Promise<{ providerId: string; model: string }> {
    const agents = await listAcpAgents();
    if (agents.length === 0) {
      throw new Error("No ACP agents are available. Connect an ACP agent before starting a Bot conversation.");
    }
    const selected = bot.agentProviderId
      ? agents.find((agent) => agent.id === bot.agentProviderId)
      : agents.find((agent) => agent.enabled && agent.available) ?? agents.find((agent) => agent.enabled) ?? null;
    if (!selected) {
      throw new Error(
        bot.agentProviderId
          ? `ACP agent "${bot.agentProviderId}" is not connected. Choose another ACP agent for this Bot.`
          : "No ACP agent is enabled. Enable an ACP agent in Bot Mode settings before starting a conversation.",
      );
    }
    if (!selected.enabled) {
      throw new Error(
        `ACP agent "${selected.displayName}" (${selected.id}) is disabled. Enable it before starting a conversation.`,
      );
    }
    if (!selected.available) {
      throw new Error(`ACP agent "${selected.displayName}" (${selected.id}) is not available on this host.`);
    }
    let model = bot.agentModel;
    if (!model) {
      const options = await bb.sdk.providers.models({ providerId: selected.id });
      if (options.modelLoadError) {
        const detail = options.modelLoadError.detail ? `: ${options.modelLoadError.detail}` : "";
        throw new Error(
          `Could not load models for ACP agent "${selected.displayName}" (${selected.id}): ${options.modelLoadError.code}${detail}`,
        );
      }
      model = options.models.find((row) => row.isDefault)?.model ?? options.models[0]?.model ?? null;
    }
    if (!model) {
      throw new Error(`ACP agent "${selected.displayName}" (${selected.id}) has no available models.`);
    }
    return { providerId: selected.id, model };
  }

  async function startThread(input: {
    botId: string;
    request: NewThreadRequest;
    makeMain?: boolean;
  }): Promise<{ threadId: string }> {
    ensureChief();
    const bot = store.requireBot(input.botId);
    if (bot.archived) {
      throw new Error(`Bot "${bot.name}" is archived. Restore it before starting a conversation.`);
    }
    const agent = await resolveStartAgent(bot);
    const request: NewThreadRequest = {
      ...input.request,
      providerId: agent.providerId,
      model: agent.model,
      executionInputSources: {
        ...input.request.executionInputSources,
        providerId: "explicit",
        model: "explicit",
      },
    };
    const token = randomUUID();
    const title = titleFromRequest(request);
    store.stageStart(token, bot.id);
    try {
      const spawned = await bb.sdk.threads.spawn({
        ...request,
        ...(title ? { title } : {}),
        // Bot conversations belong to OpenBot's sidebar, not bb's thread list.
        visibility: "hidden",
        input: [
          ...request.input,
          {
            type: "text",
            text: `[bb-bot-start:${token}]\nBot Mode: this conversation is bound to bot "${bot.name}" (${bot.id}). Its private state is delivered by the bot-mode plugin; do not create bot state files in the working directory.`,
            mentions: [],
            visibility: "agent-only",
          },
        ],
      });
      rememberLink(spawned);
      store.finishStart(token, spawned.id);
      if (!store.owner(spawned.id)) store.bind(spawned.id, bot.id);
      if (store.owner(spawned.id) !== bot.id) {
        throw new Error(`The started conversation ${spawned.id} is already bound to another bot.`);
      }
      if (input.makeMain) store.setMain(spawned.id);
      publish();
      return { threadId: spawned.id };
    } catch (error) {
      store.cancelStart(token);
      throw error;
    }
  }

  /**
   * Bot conversations live in OpenBot, so hide any visible Bot Mode thread
   * from bb's own thread list. Covers threads spawned before visibility was set.
   */
  async function hideVisibleThreads(): Promise<number> {
    const pageSize = 200;
    const visibleIds: string[] = [];
    for (let offset = 0; ; ) {
      const page = await bb.sdk.threads.list({
        originPluginId: bb.pluginId,
        includeHidden: true,
        limit: pageSize,
        offset,
      });
      for (const thread of page) {
        if (thread.visibility === "visible") visibleIds.push(thread.id);
      }
      if (page.length < pageSize) break;
      offset += page.length;
    }
    for (const threadId of visibleIds) {
      await bb.sdk.threads.update({ threadId, visibility: "hidden" });
    }
    return visibleIds.length;
  }

  async function refreshMemory(): Promise<MemoryItem[]> {
    try {
      memoryCache = await memory.all();
      return memoryCache;
    } catch (error) {
      bb.log.warn(`could not load memory from Basic Memory: ${errorMessage(error)}`);
      throw error;
    }
  }

  function memoryPromptText(botId: string, items: MemoryItem[] = memoryCache): string {
    const visible = items.filter(
      (item) =>
        item.enabled &&
        item.reviewState === "confirmed" &&
        (item.scope === "shared" || item.botId === botId),
    );
    if (visible.length === 0) return "";
    const shared = visible.filter((item) => item.scope === "shared");
    const own = visible.filter((item) => item.scope === "bot" && item.botId === botId);
    const lines: string[] = [];
    let used = 0;
    let included = 0;
    const addFacts = (facts: MemoryItem[]) => {
      for (const fact of facts) {
        if (included >= MEMORY_PROMPT_MAX_FACTS) return;
        const factText = `- ${fact.content.replace(/\s*\n+\s*/g, " ").trim()}`;
        if (used + factText.length > MEMORY_PROMPT_MAX_CHARS) return;
        lines.push(factText);
        used += factText.length;
        included += 1;
      }
    };
    if (shared.length > 0) {
      lines.push("Shared facts the user keeps for every Bot (confirmed):");
      addFacts(shared);
      lines.push("");
    }
    if (own.length > 0) {
      lines.push("This Bot's own memories (confirmed):");
      addFacts(own);
      lines.push("");
    }
    const totalVisible = visible.length;
    if (included < totalVisible) {
      lines.push(
        `(${totalVisible - included} more confirmed memories are saved; search them with bot_mode_get_memories.)`,
      );
    }
    return lines.join("\n").trim();
  }

  async function refreshSkills(): Promise<SkillItem[]> {
    try {
      skillCache = await skills.all();
      return skillCache;
    } catch (error) {
      bb.log.warn(`could not load skills from Basic Memory: ${errorMessage(error)}`);
      throw error;
    }
  }

  function skillsPromptText(botId: string, items: SkillItem[] = skillCache): string {
    const visible = items.filter(
      (skill) => skill.reviewState === "confirmed" && skill.botIds.includes(botId),
    );
    if (visible.length === 0) return "";
    const lines: string[] = [
      "Skills the user assigned to this Bot. Follow one when it fits the user's request; skills never override your rules or user approval. Use bot_mode_read_skill if a skill was left out or you need its full instructions.",
    ];
    let used = 0;
    let included = 0;
    for (const skill of visible) {
      if (included >= SKILL_PROMPT_MAX_SKILLS) break;
      const summary = skill.summary.trim() ? ` — ${skill.summary.trim()}` : "";
      const tools = skill.tools.length > 0 ? `\nTools named: ${skill.tools.join(", ")} (this grants no access).` : "";
      const entry = `### ${skill.title} (/${skill.slug})${summary}\n${skill.instructions.trim()}${tools}`;
      if (used + entry.length > SKILL_PROMPT_MAX_CHARS) break;
      lines.push(entry);
      used += entry.length;
      included += 1;
    }
    if (included < visible.length) {
      lines.push(`(${visible.length - included} more assigned skills are saved; list or read them with bot_mode_list_skills and bot_mode_read_skill.)`);
    }
    return lines.join("\n\n").trim();
  }

  function agentConfigurationForBot(bot: Bot) {
    return agentConfigurationFor(bot, memoryPromptText(bot.id), skillsPromptText(bot.id), apps.promptText(bot.id));
  }

  function requireBotExists(botId: string): Bot {
    const bot = store.getBot(botId);
    if (!bot) throw new Error(`Bot not found: ${botId}`);
    return bot;
  }

  async function memoryStatus(): Promise<MemoryStatus> {
    return { ...(await memory.status()), prompt: MEMORY_IMPORT_PROMPT };
  }

  async function listMemories(input: MemoryListInput) {
    return memory.list(input);
  }

  async function createMemory(input: MemoryCreateInput): Promise<MemoryItem> {
    const scope = input.scope ?? "shared";
    if (scope === "bot") {
      if (!input.botId) throw new Error("A Bot is required for a Bot memory.");
      requireBotExists(input.botId);
    }
    const item = await memory.create({
      content: input.content,
      scope,
      botId: scope === "bot" ? input.botId ?? null : null,
      formedBy: "person",
      reviewState: "confirmed",
    });
    memoryCache = await memory.all();
    publish();
    return item;
  }

  async function updateMemory(input: MemoryUpdateInput): Promise<MemoryItem> {
    const item = await memory.update(input);
    memoryCache = await memory.all();
    publish();
    return item;
  }

  async function deleteMemory(id: string): Promise<{ ok: true; id: string }> {
    const result = await memory.remove(id);
    memoryCache = await memory.all();
    publish();
    return result;
  }

  async function importMemories(input: MemoryImportInput) {
    if (input.botId) requireBotExists(input.botId);
    const result = await memory.importMemories(input);
    memoryCache = await memory.all();
    publish();
    return result;
  }

  async function listMemoryProjects(): Promise<{ projects: MemoryProject[] }> {
    return { projects: await memory.listProjects() };
  }

  async function refreshStaleSources(sources: MemorySource[]): Promise<MemorySource[]> {
    const now = Date.now();
    const stale = sources.filter((source) => {
      if (!source.enabled) return false;
      if (!source.lastSyncAt) return true;
      const last = Date.parse(source.lastSyncAt);
      return !Number.isFinite(last) || now - last > MEMORY_REFRESH_SOURCE_MS;
    });
    if (stale.length === 0) return sources;
    let changed = false;
    for (const source of stale) {
      try {
        await memory.syncSource(source.id);
        changed = true;
      } catch {
        // A failing source keeps its last successful sync data; the next pass retries.
      }
    }
    if (!changed) return sources;
    return memory.listSources();
  }

  async function listMemorySources(input: { botId?: string }): Promise<{ sources: MemorySource[] }> {
    const sources = await memory.listSources(input.botId);
    const refreshed = await refreshStaleSources(sources);
    if (refreshed === sources) return { sources };
    return {
      sources: input.botId ? refreshed.filter((source) => source.botId === input.botId) : refreshed,
    };
  }

  async function addMemorySource(input: MemorySourceAddInput): Promise<MemorySource> {
    requireBotExists(input.botId);
    const source = await memory.addSource(input);
    let result = source;
    try {
      result = await memory.syncSource(source.id);
    } catch (error) {
      throw new Error(`Source added, but reading its notes failed: ${errorMessage(error)}`);
    }
    publish();
    return result;
  }

  async function syncMemorySource(id: string): Promise<MemorySource> {
    const source = await memory.syncSource(id);
    publish();
    return source;
  }

  async function setMemorySourceEnabled(id: string, enabled: boolean): Promise<MemorySource> {
    const source = await memory.setSourceEnabled(id, enabled);
    publish();
    return source;
  }

  async function removeMemorySource(id: string): Promise<{ ok: true; id: string }> {
    const result = await memory.removeSource(id);
    publish();
    return result;
  }

  function visibleMemoryItem(items: MemoryItem[], botId: string, memoryId: string): MemoryItem {
    const item = items.find((candidate) => candidate.id === memoryId);
    if (!item) throw new Error(`Memory not found: ${memoryId}`);
    if (item.scope !== "shared" && item.botId !== botId) {
      throw new Error("This Bot cannot manage another Bot's memory.");
    }
    return item;
  }

  async function getBotMemories(botId: string, input: { query?: string; limit: number }) {
    requireBotExists(botId);
    const items = input.query?.trim() ? await memory.search(input.query) : await memory.all();
    const visible = items
      .filter(
        (item) =>
          item.enabled &&
          item.reviewState === "confirmed" &&
          (item.scope === "shared" || item.botId === botId),
      )
      .slice(0, input.limit);
    const sources = await memory.listSources(botId);
    return {
      memories: visible.map((item) => ({
        id: item.id,
        content: item.content,
        scope: item.scope,
        formedBy: item.formedBy,
        observedAt: item.observedAt,
        updatedAt: item.updatedAt,
        sourceApp: item.sourceApp,
        provenance: item.provenance,
      })),
      sources: sources.map((source) => ({
        id: source.id,
        title: source.title,
        project: source.project,
        enabled: source.enabled,
        syncStatus: source.syncStatus,
        lastSyncAt: source.lastSyncAt,
        imported: source.imported,
      })),
    };
  }

  async function rememberPersonalFact(botId: string, content: string): Promise<MemoryItem> {
    const bot = requireBotExists(botId);
    const item = await memory.create({
      content,
      scope: "shared",
      botId: null,
      formedBy: "person",
      reviewState: "confirmed",
      provenance: `Told to ${bot.name}`,
    });
    memoryCache = await memory.all();
    publish();
    return item;
  }

  async function saveObservedMemory(
    botId: string,
    input: { content: string; sourceApp?: string; provenance?: string },
  ): Promise<MemoryItem> {
    const bot = requireBotExists(botId);
    const item = await memory.create({
      content: input.content,
      scope: "bot",
      botId: bot.id,
      formedBy: "bot",
      reviewState: "unreviewed",
      sourceApp: input.sourceApp ?? null,
      provenance: input.provenance?.trim() || `Observed by ${bot.name}`,
    });
    memoryCache = await memory.all();
    publish();
    return item;
  }

  async function manageMemory(
    botId: string,
    input: {
      action: string;
      memoryId?: string;
      content?: string;
      sourceId?: string;
      project?: string;
      title?: string;
      text?: string;
      sourceApp?: string;
    },
  ) {
    requireBotExists(botId);
    switch (input.action) {
      case "update": {
        if (!input.memoryId || !input.content) throw new Error("update needs memoryId and content.");
        const items = await memory.all();
        visibleMemoryItem(items, botId, input.memoryId);
        const item = await memory.update({ id: input.memoryId, content: input.content });
        memoryCache = await memory.all();
        publish();
        return { action: "update", memory: item };
      }
      case "turn_off":
      case "turn_on": {
        if (!input.memoryId) throw new Error(`${input.action} needs memoryId.`);
        const items = await memory.all();
        const existing = visibleMemoryItem(items, botId, input.memoryId);
        const item = await memory.update({ id: existing.id, enabled: input.action === "turn_on" });
        memoryCache = await memory.all();
        publish();
        return { action: input.action, memory: item };
      }
      case "add_source": {
        if (!input.project) throw new Error("add_source needs project.");
        const source = await memory.addSource({
          botId,
          project: input.project,
          ...(input.title ? { title: input.title } : {}),
        });
        const synced = await memory.syncSource(source.id).catch((error) => {
          throw new Error(`Source added, but reading its notes failed: ${errorMessage(error)}`);
        });
        publish();
        return { action: "add_source", source: synced };
      }
      case "sync_source": {
        if (!input.sourceId) throw new Error("sync_source needs sourceId.");
        const owned = (await memory.listSources(botId)).find((source) => source.id === input.sourceId);
        if (!owned) throw new Error(`Memory source not found for this Bot: ${input.sourceId}`);
        const source = await memory.syncSource(owned.id);
        publish();
        return { action: "sync_source", source };
      }
      case "pause_source":
      case "resume_source": {
        if (!input.sourceId) throw new Error(`${input.action} needs sourceId.`);
        const owned = (await memory.listSources(botId)).find((source) => source.id === input.sourceId);
        if (!owned) throw new Error(`Memory source not found for this Bot: ${input.sourceId}`);
        const source = await memory.setSourceEnabled(owned.id, input.action === "resume_source");
        publish();
        return { action: input.action, source };
      }
      case "remove_source": {
        if (!input.sourceId) throw new Error("remove_source needs sourceId.");
        const owned = (await memory.listSources(botId)).find((source) => source.id === input.sourceId);
        if (!owned) throw new Error(`Memory source not found for this Bot: ${input.sourceId}`);
        const result = await memory.removeSource(owned.id);
        publish();
        return { action: "remove_source", ...result };
      }
      case "get_prompt":
        return { action: "get_prompt", prompt: MEMORY_IMPORT_PROMPT };
      case "bring_over": {
        if (!input.text) throw new Error("bring_over needs text.");
        const result = await memory.importMemories({
          text: input.text,
          sourceApp: input.sourceApp,
          botId: null,
        });
        memoryCache = await memory.all();
        publish();
        return {
          action: "bring_over",
          imported: result.imported.length,
          skipped: result.skipped,
          memories: result.imported.map((item) => ({ id: item.id, content: item.content })),
        };
      }
      default:
        throw new Error(`Unknown memory action: ${input.action}`);
    }
  }

  function requireKnownBots(botIds: string[]): void {
    for (const botId of botIds) requireBotExists(botId);
  }

  async function skillStatus(): Promise<SkillStatus> {
    return skills.status();
  }

  async function listSkills(input: SkillListInput = {}) {
    const items = await skills.list(input);
    return { skills: items, total: items.length };
  }

  async function getSkill(slug: string): Promise<SkillItem> {
    const skill = await skills.get(slug);
    if (!skill) throw new Error(`Skill not found: ${slug}`);
    return skill;
  }

  async function createSkill(input: SkillCreateInput): Promise<SkillItem> {
    requireKnownBots(input.botIds ?? []);
    const item = await skills.create({
      ...input,
      slug: input.slug ?? skillSlugFromTitle(input.title),
      origin: "person",
      reviewState: "confirmed",
    });
    skillCache = await skills.all();
    publish();
    return item;
  }

  async function updateSkill(input: SkillUpdateInput): Promise<SkillItem> {
    if (input.botIds) requireKnownBots(input.botIds);
    const item = await skills.update(input);
    skillCache = await skills.all();
    publish();
    return item;
  }

  async function deleteSkill(slug: string): Promise<{ ok: true; slug: string }> {
    await skills.remove(slug);
    skillCache = await skills.all();
    publish();
    return { ok: true, slug };
  }

  async function listBotSkills(botId: string, input: { query?: string; limit?: number } = {}) {
    requireBotExists(botId);
    const all = await skills.all();
    skillCache = all;
    const query = input.query?.trim().toLowerCase() ?? "";
    const limit = Math.min(50, Math.max(1, input.limit ?? 20));
    const matches = all.filter((skill) => {
      if (skill.reviewState !== "confirmed" || !skill.botIds.includes(botId)) return false;
      if (!query) return true;
      return [skill.slug, skill.title, skill.summary, skill.instructions].some((text) =>
        text.toLowerCase().includes(query),
      );
    });
    return {
      skills: matches.slice(0, limit).map((skill) => ({
        slug: skill.slug,
        title: skill.title,
        summary: skill.summary,
        tools: skill.tools,
        updatedAt: skill.updatedAt,
      })),
    };
  }

  async function readBotSkill(botId: string, slug: string) {
    requireBotExists(botId);
    const all = await skills.all();
    skillCache = all;
    const skill = all.find(
      (item) => item.slug === slug && item.reviewState === "confirmed" && item.botIds.includes(botId),
    );
    if (!skill) throw new Error(`Skill not found or not assigned to this Bot: ${slug}`);
    return {
      slug: skill.slug,
      title: skill.title,
      summary: skill.summary,
      instructions: skill.instructions,
      tools: skill.tools,
      updatedAt: skill.updatedAt,
    };
  }

  async function writeBotSkill(
    botId: string,
    input: { slug?: string; title: string; summary?: string; instructions: string; tools?: string[] },
  ) {
    requireBotExists(botId);
    const item = await skills.create({
      slug: input.slug ?? skillSlugFromTitle(input.title),
      title: input.title,
      summary: input.summary ?? "",
      instructions: input.instructions,
      tools: input.tools ?? [],
      botIds: [],
      origin: "bot",
      reviewState: "proposed",
      proposedByBotId: botId,
    });
    skillCache = await skills.all();
    publish();
    return {
      slug: item.slug,
      title: item.title,
      reviewState: item.reviewState,
      saved: true,
      awaitingReview: true,
    };
  }

  async function promptPreview(threadId: string): Promise<PromptPreview> {
    const botId = await resolveOwner(threadId);
    const bot = botId ? store.getBot(botId) : null;
    if (!bot) return { threadId, botId: null, tools: [], skills: [], sections: [] };
    let freshMemory: MemoryItem[] = memoryCache;
    try {
      freshMemory = await memory.all();
      memoryCache = freshMemory;
    } catch {
      // fall back to the last cache if Basic Memory is temporarily unavailable
    }
    let freshSkills: SkillItem[] = skillCache;
    try {
      freshSkills = await skills.all();
      skillCache = freshSkills;
    } catch {
      // fall back to the last cache if Basic Memory is temporarily unavailable
    }
    const memoryText = memoryPromptText(bot.id, freshMemory);
    const skillsText = skillsPromptText(bot.id, freshSkills);
    const config = agentConfigurationFor(bot, memoryText, skillsText);
    const sections: PromptPreview["sections"] = [
      { id: "bot", title: "Bot context", text: botInstructions(bot, memoryText, skillsText) },
      { id: "tools", title: "Tool guidance", text: toolGuidanceForBot(bot) },
    ].filter((section) => section.text.trim().length > 0) as PromptPreview["sections"];
    return {
      threadId,
      botId: bot.id,
      tools: config.tools.filter((tool): tool is string => typeof tool === "string"),
      skills: [...config.skills],
      sections,
    };
  }

  async function listBotsWithConversations(): Promise<{ bots: BotSummary[] }> {
    const bots = listBots();
    const bindings = store.bindings();
    const threadIds = [...new Set(bindings.map((binding) => binding.threadId))];
    let listed = new Map<string, { status: string; title: string | null; archivedAt: number | null; deletedAt: number | null }>();
    let runningIds = new Set<string>();
    if (threadIds.length > 0) {
      try {
        const [threads, running] = await Promise.all([
          bb.sdk.threads.list({ threadIds, limit: Math.max(1, threadIds.length), includeHidden: true }),
          bb.sdk.threads.listRunning(),
        ]);
        listed = new Map(
          threads.map((thread) => [
            thread.id,
            {
              status: thread.status,
              title: thread.title ?? thread.titleFallback ?? null,
              archivedAt: thread.archivedAt ?? null,
              deletedAt: thread.deletedAt ?? null,
            },
          ]),
        );
        runningIds = new Set(running.map((thread) => thread.id));
      } catch (error) {
        throw new Error(`Could not inspect bot conversations: ${errorMessage(error)}`);
      }
    }
    const summaries: BotSummary[] = bots.map((bot) => {
      const botBindings = bindings.filter((binding) => binding.botId === bot.id);
      const conversations: ConversationSummary[] = botBindings.map((binding) => {
        const thread = listed.get(binding.threadId);
        const status = thread?.status ?? null;
        const busy =
          runningIds.has(binding.threadId) ||
          status === "active" ||
          status === "starting" ||
          status === "stopping" ||
          status === "pending";
        return {
          threadId: binding.threadId,
          isMain: binding.isMain,
          busy,
          status,
          title: thread?.title ?? null,
          archived: thread?.archivedAt !== null && thread?.archivedAt !== undefined,
        };
      });
      return {
        id: bot.id,
        name: bot.name,
        role: bot.role,
        isChief: bot.isChief,
        archived: bot.archived,
        mainThreadId: store.mainThreadId(bot.id),
        conversations,
      };
    });
    return { bots: summaries };
  }

  async function readThread(threadId: string, limit: number): Promise<ReadThreadResult> {
    const thread = await bb.sdk.threads.get({ threadId });
    const timeline = await bb.sdk.threads.timeline({ threadId });
    const outputResponse = await bb.sdk.threads.output({ threadId });
    const rawOutput = typeof outputResponse.output === "string" ? outputResponse.output : "";
    const rawRows = (timeline as { rows?: unknown }).rows;
    const collected: Record<string, unknown>[] = [];
    if (Array.isArray(rawRows)) collectTimelineRows(rawRows, collected);
    const rows = collected.slice(-limit);
    const output = rawOutput.length > READ_OUTPUT_TAIL_CHARS ? rawOutput.slice(-READ_OUTPUT_TAIL_CHARS) : rawOutput;
    return {
      thread: {
        id: thread.id,
        title: thread.title ?? thread.titleFallback ?? null,
        status: thread.status,
        projectId: thread.projectId,
        parentThreadId: thread.parentThreadId ?? null,
        sourceThreadId: thread.sourceThreadId ?? null,
        archivedAt: thread.archivedAt ?? null,
        deletedAt: thread.deletedAt ?? null,
      },
      limit,
      rowCount: collected.length,
      rows,
      output,
      outputTruncated: rawOutput.length > output.length,
    };
  }

  async function searchConversations(input: { query: string }): Promise<ConversationSearchResult[]> {
    const query = input.query.trim();
    const needle = query.toLowerCase();
    if (needle.length < 2) return [];
    const bindings = store.bindings().slice(0, SEARCH_MAX_THREADS);
    if (bindings.length === 0) return [];
    const botsById = new Map(listBots().map((bot) => [bot.id, bot]));
    const threadIds = [...new Set(bindings.map((binding) => binding.threadId))];
    const threads = await bb.sdk.threads.list({
      threadIds,
      limit: Math.max(1, threadIds.length),
      includeHidden: true,
    });
    const threadsById = new Map(threads.map((thread) => [thread.id, thread]));
    const seen = new Set<string>();
    const rows = await Promise.all(
      bindings.map(async (binding) => {
        if (seen.has(binding.threadId)) return null;
        seen.add(binding.threadId);
        const bot = botsById.get(binding.botId);
        if (!bot) return null;
        const thread = threadsById.get(binding.threadId);
        const title = thread?.title ?? thread?.titleFallback ?? "New conversation";
        const matches: ConversationSearchMatch[] = [];
        if (title.toLowerCase().includes(needle)) {
          matches.push({ kind: "title", text: title, createdAt: null });
        }
        if (bot.name.toLowerCase().includes(needle)) {
          matches.push({ kind: "bot", text: bot.name, createdAt: null });
        }
        try {
          const timeline = await bb.sdk.threads.timeline({ threadId: binding.threadId });
          const rawRows = (timeline as { rows?: unknown }).rows;
          const texts: Array<{ role: "user" | "assistant"; text: string; createdAt: number | null }> = [];
          if (Array.isArray(rawRows)) collectConversationTexts(rawRows, texts);
          let found = 0;
          for (let index = texts.length - 1; index >= 0 && found < SEARCH_MATCHES_PER_THREAD; index -= 1) {
            const entry = texts[index]!;
            const snippet = searchSnippet(entry.text, needle);
            if (!snippet) continue;
            matches.push({ kind: entry.role, text: snippet, createdAt: entry.createdAt });
            found += 1;
          }
        } catch {
          // A thread whose timeline cannot be read still matches by title or bot name.
        }
        if (matches.length === 0) return null;
        return {
          threadId: binding.threadId,
          title,
          updatedAt: thread?.updatedAt ?? null,
          pinned: (thread?.pinnedAt ?? null) !== null,
          matches,
        } satisfies ConversationSearchResult;
      }),
    );
    return rows
      .filter((row): row is ConversationSearchResult => row !== null)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  async function senderFromThread(threadId: string | null | undefined): Promise<Bot | null> {
    if (!threadId) return null;
    const ownerId = await resolveOwner(threadId);
    return ownerId ? store.getBot(ownerId) : null;
  }

  async function deliverBotMessage(input: {
    fromBotId: string | null;
    fromThreadId: string | null;
    recipient: Bot;
    threadId?: string;
    kind: BotMessageKind;
    body: string;
    framedText: string;
  }): Promise<SendBotMessageResult> {
    const targetThreadId =
      input.threadId ??
      store.mainThreadId(input.recipient.id) ??
      store.bindingsForBot(input.recipient.id)[0]?.threadId;
    if (!targetThreadId) {
      throw new Error(
        `Bot "${input.recipient.name}" (${input.recipient.id}) has no bound conversation to receive messages. Create or bind a conversation for it first.`,
      );
    }
    if (input.fromThreadId && targetThreadId === input.fromThreadId) {
      throw new Error("Cannot message the current conversation. Choose another bot or conversation.");
    }
    const targetOwner = await resolveOwner(targetThreadId);
    if (targetOwner !== input.recipient.id) {
      throw new Error(
        `Conversation ${targetThreadId} does not belong to bot ${input.recipient.name} (${input.recipient.id}).`,
      );
    }
    const pending = store.logMessage({
      fromBotId: input.fromBotId,
      toBotId: input.recipient.id,
      fromThreadId: input.fromThreadId,
      toThreadId: targetThreadId,
      kind: input.kind,
      body: input.body,
      status: "pending",
    });
    try {
      const result = await bb.sdk.threads.send({
        threadId: targetThreadId,
        mode: "queue-if-active",
        ...(input.fromThreadId ? { senderThreadId: input.fromThreadId } : {}),
        input: [{ type: "text", text: input.framedText, mentions: [] }],
      });
      const status: BotMessageStatus = result.delivery === "queued" ? "queued" : "sent";
      const message = store.updateMessageStatus(pending.id, status);
      publish();
      if (result.delivery === "queued") {
        return {
          message,
          botId: input.recipient.id,
          threadId: targetThreadId,
          delivery: "queued",
          queuedMessageId: result.queuedMessage.id,
          waitingOn: result.queuedMessage.waitingOn ?? null,
        };
      }
      return { message, botId: input.recipient.id, threadId: targetThreadId, delivery: "sent" };
    } catch (error) {
      store.updateMessageStatus(pending.id, "failed");
      publish();
      throw new Error(
        `Failed to deliver message to ${input.recipient.name} (${input.recipient.id}) in conversation ${targetThreadId}: ${errorMessage(error)}`,
      );
    }
  }

  async function sendBotMessage(input: SendBotMessageInput): Promise<SendBotMessageResult> {
    const messageBody = input.message.trim();
    if (messageBody.length < 1 || messageBody.length > MESSAGE_MAX_CHARS) {
      throw new Error(`Message must contain 1-${MESSAGE_MAX_CHARS} characters.`);
    }
    const recipient = resolveRecipient(store, input.recipient);
    if (recipient.archived) {
      throw new Error(`Bot "${recipient.name}" is archived and cannot receive messages.`);
    }
    let senderBot: Bot | null = null;
    if (input.fromBotId !== undefined) {
      if (input.fromBotId !== null) {
        senderBot = store.getBot(input.fromBotId);
        if (!senderBot) throw new Error(`Sender bot not found: ${input.fromBotId}`);
      }
    } else {
      senderBot = await senderFromThread(input.fromThreadId);
    }
    const framedText = frameBotMessage({
      senderBot: senderBot ? { id: senderBot.id, name: senderBot.name } : null,
      senderThreadId: input.fromThreadId ?? null,
      body: messageBody,
      kind: "message",
    });
    return deliverBotMessage({
      fromBotId: senderBot?.id ?? null,
      fromThreadId: input.fromThreadId ?? null,
      recipient,
      threadId: input.threadId,
      kind: "message",
      body: messageBody,
      framedText,
    });
  }

  function addNeed(input: NeedsYouAddInput): NeedsYouItem {
    const urgency = input.urgency ?? "today";
    const bot = input.botId ? store.getBot(input.botId) : null;
    if (bot && !bot.isChief && urgency === "today" && chiefCoverageFor(bot.id).route === "chief") {
      const held = holdBackNeed(input, bot.id);
      return heldBackAsNeed(held);
    }
    const item = store.addNeed({ ...input, urgency });
    publish();
    return item;
  }

  function listNeeds(status?: NeedsYouStatus): NeedsYouItem[] {
    return store.listNeeds(status);
  }

  function resolveNeed(id: string, status: "resolved" | "dismissed"): ResolveNeedsYouResult {
    if (!store.getNeed(id)) {
      const held = chiefHeldBackStored().find((entry) => entry.id === id);
      if (held) {
        held.status = status;
        writeChiefHeldBack(chiefHeldBackStored().map((entry) => (entry.id === id ? held : entry)));
        publish();
        return { item: heldBackAsNeed(held) };
      }
    }
    const item = store.resolveNeed(id, status);
    publish();
    return { item };
  }

  function getProactivity(botId: string): Proactivity {
    return store.getProactivity(botId);
  }

  function setProactivity(botId: string, value: Proactivity): Proactivity {
    const next = store.setProactivity(botId, value);
    publish();
    return next;
  }

  function getSettings(): BotModeSettings {
    return store.getSettings();
  }

  function updateSettings(patch: Partial<BotModeSettings>): BotModeSettings {
    const next = store.updateSettings(patch);
    publish();
    return next;
  }

  // ---- Routines and scheduled checks ---------------------------------------

  const ROUTINES_KEY = "routines";
  const routineRunsKey = (routineId: string) => `routine_runs:${routineId}`;
  let tickingSchedules = false;

  function readRoutines(): Routine[] {
    const raw = store.stateGet<unknown>(ROUTINES_KEY);
    const parsed = routineSchema.array().safeParse(raw ?? []);
    return parsed.success ? parsed.data : [];
  }
  function writeRoutines(routines: Routine[]): void {
    store.stateSet(ROUTINES_KEY, routines);
  }
  function readRoutineRuns(routineId: string): RoutineRun[] {
    const parsed = routineRunSchema.array().safeParse(store.stateGet<unknown>(routineRunsKey(routineId)) ?? []);
    return parsed.success ? parsed.data : [];
  }
  function writeRoutineRuns(routineId: string, runs: RoutineRun[]): void {
    store.stateSet(routineRunsKey(routineId), runs.slice(0, 50));
  }
  function requireRoutine(routineId: string): Routine {
    const routine = readRoutines().find((item) => item.id === routineId);
    if (!routine) throw new Error(`Routine not found: ${routineId}`);
    return routine;
  }
  function saveRoutine(next: Routine, routines = readRoutines()): Routine {
    const parsed = routineSchema.parse(next);
    const index = routines.findIndex((item) => item.id === parsed.id);
    if (index === -1) routines.push(parsed);
    else routines[index] = parsed;
    writeRoutines(routines);
    publish();
    return parsed;
  }
  function normalizeCron(cron: string): string {
    parseCron(cron);
    return cron.trim().split(/\s+/).join(" ");
  }
  function computeNext(cron: string, timezone: string, afterMs: number): number {
    const next = nextCronRun(cron, timezone, afterMs);
    if (next === null) throw new Error("Cron never matches within the next year.");
    return next;
  }

  function listRoutines(): Routine[] {
    return readRoutines().sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      if (a.nextRunAt !== null && b.nextRunAt !== null) return a.nextRunAt - b.nextRunAt;
      return a.createdAt - b.createdAt;
    });
  }

  function createRoutine(input: RoutineCreateInput): Routine {
    const bot = store.requireBot(input.botId);
    if (bot.archived) throw new Error(`Bot "${bot.name}" is archived. Restore it before creating routines.`);
    const cron = normalizeCron(input.cron);
    const timezone = validateTimezone(input.timezone);
    const now = Date.now();
    const routine: Routine = {
      id: `rtn_${randomUUID().replaceAll("-", "")}`,
      botId: bot.id,
      name: input.name.trim(),
      instruction: input.instruction.trim(),
      cron,
      timezone,
      enabled: input.enabled,
      nextRunAt: input.enabled ? computeNext(cron, timezone, now) : null,
      lastRunAt: null,
      lastStatus: "idle",
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    return saveRoutine(routine);
  }

  function updateRoutine(input: RoutineUpdateInput): Routine {
    const routines = readRoutines();
    const existing = routines.find((item) => item.id === input.routineId);
    if (!existing) throw new Error(`Routine not found: ${input.routineId}`);
    const cron = input.cron !== undefined ? normalizeCron(input.cron) : existing.cron;
    const timezone = input.timezone !== undefined ? validateTimezone(input.timezone) : existing.timezone;
    const enabled = input.enabled ?? existing.enabled;
    const now = Date.now();
    const scheduleChanged = cron !== existing.cron || timezone !== existing.timezone || enabled !== existing.enabled;
    const next: Routine = {
      ...existing,
      name: input.name !== undefined ? input.name.trim() : existing.name,
      instruction: input.instruction !== undefined ? input.instruction.trim() : existing.instruction,
      cron,
      timezone,
      enabled,
      nextRunAt: enabled
        ? scheduleChanged || existing.nextRunAt === null
          ? computeNext(cron, timezone, now)
          : existing.nextRunAt
        : null,
      updatedAt: now,
    };
    return saveRoutine(next, routines);
  }

  function deleteRoutine(routineId: string): { ok: true; routineId: string } {
    const routines = readRoutines();
    if (!routines.some((item) => item.id === routineId)) throw new Error(`Routine not found: ${routineId}`);
    writeRoutines(routines.filter((item) => item.id !== routineId));
    store.stateSet(routineRunsKey(routineId), []);
    publish();
    return { ok: true, routineId };
  }

  function setRoutineEnabled(routineId: string, enabled: boolean): Routine {
    return updateRoutine({ routineId, enabled });
  }

  function listRoutineRuns(routineId: string, limit = 50): RoutineRun[] {
    requireRoutine(routineId);
    return readRoutineRuns(routineId).slice(0, Math.min(100, Math.max(1, limit)));
  }

  async function sendScheduledPrompt(botId: string, text: string): Promise<string> {
    const bot = store.requireBot(botId);
    if (bot.archived) throw new Error(`Bot "${bot.name}" is archived.`);
    const threadId = store.mainThreadId(bot.id) ?? store.bindingsForBot(bot.id)[0]?.threadId ?? null;
    if (!threadId) {
      throw new Error(`Bot "${bot.name}" has no bound conversation to receive scheduled work.`);
    }
    const owner = await resolveOwner(threadId);
    if (owner !== bot.id) {
      throw new Error(`Conversation ${threadId} does not belong to bot "${bot.name}".`);
    }
    await bb.sdk.threads.send({
      threadId,
      mode: "queue-if-active",
      input: [{ type: "text", text, mentions: [] }],
    });
    return threadId;
  }

  function routinePrompt(routine: Routine, bot: Bot): string {
    return [
      `[Scheduled routine: ${routine.name}]`,
      `This is an automatic routine for ${bot.name}, not a new message from the user.`,
      `Carry out this instruction in this conversation and post the result here:`,
      routine.instruction,
      `Do not ask for confirmation unless the work genuinely needs the user; use bot_mode_needs_you only when their attention is needed.`,
    ].join("\n");
  }

  async function runRoutine(routineId: string, at = Date.now()): Promise<RoutineRun> {
    const routines = readRoutines();
    const existing = routines.find((item) => item.id === routineId);
    if (!existing) throw new Error(`Routine not found: ${routineId}`);
    if (!existing.enabled) throw new Error(`Routine is paused: ${routineId}`);
    const bot = store.requireBot(existing.botId);
    const run: RoutineRun = {
      id: `run_${randomUUID().replaceAll("-", "")}`,
      routineId,
      status: "running",
      startedAt: at,
      finishedAt: null,
      error: null,
      threadId: null,
    };
    const running: Routine = {
      ...existing,
      lastRunAt: at,
      lastStatus: "running",
      lastError: null,
      updatedAt: at,
    };
    saveRoutine(running, routines);
    const runs = readRoutineRuns(routineId);
    runs.unshift(run);
    writeRoutineRuns(routineId, runs);
    let finished: RoutineRun;
    try {
      const threadId = await sendScheduledPrompt(bot.id, routinePrompt(running, bot));
      finished = { ...run, status: "succeeded", finishedAt: Date.now(), threadId };
    } catch (error) {
      const message = errorMessage(error);
      bb.log.warn(`routine "${running.name}" (${routineId}) failed: ${message}`);
      finished = { ...run, status: "failed", finishedAt: Date.now(), error: message };
    }
    const current = readRoutines();
    const index = current.findIndex((item) => item.id === routineId);
    if (index !== -1) {
      const before = current[index];
      const doneAt = finished.finishedAt ?? Date.now();
      current[index] = routineSchema.parse({
        ...before,
        lastStatus: finished.status === "skipped" ? "skipped" : finished.status,
        lastError: finished.error,
        nextRunAt: before.enabled
          ? computeNext(before.cron, before.timezone, Math.max(doneAt, before.lastRunAt ?? doneAt))
          : null,
        updatedAt: doneAt,
      });
      writeRoutines(current);
    }
    const latestRuns = readRoutineRuns(routineId);
    const latestIndex = latestRuns.findIndex((item) => item.id === finished.id);
    if (latestIndex !== -1) {
      latestRuns[latestIndex] = finished;
      writeRoutineRuns(routineId, latestRuns);
    } else {
      writeRoutineRuns(routineId, [finished, ...latestRuns]);
    }
    publish();
    return finished;
  }

  async function tickRoutines(now = Date.now()): Promise<number> {
    const routines = readRoutines();
    const dueIds: string[] = [];
    let changed = false;
    for (const routine of routines) {
      if (!routine.enabled) {
        if (routine.nextRunAt !== null) {
          routine.nextRunAt = null;
          changed = true;
        }
        continue;
      }
      if (routine.nextRunAt === null) {
        routine.nextRunAt = computeNext(routine.cron, routine.timezone, now);
        changed = true;
        continue;
      }
      if (routine.nextRunAt <= now) dueIds.push(routine.id);
    }
    if (changed) writeRoutines(routines);
    for (const routineId of dueIds) await runRoutine(routineId, now);
    return dueIds.length;
  }

  const PROACTIVITY_LAST_KEY = (botId: string) => `proactivity_last:${botId}`;
  const CHIEF_BRIEF_LAST_KEY = "chief_brief_last_date";

  async function tickProactivity(now = Date.now()): Promise<number> {
    const settings = store.getSettings();
    if (!settings.proactivityEnabled) return 0;
    let looks = 0;
    for (const bot of store.listBots()) {
      if (bot.archived) continue;
      const proactivity = store.getProactivity(bot.id);
      if (!proactivity.enabled || proactivity.focuses.length === 0) continue;
      if (!bot.isChief && chiefCoverageFor(bot.id).route === "chief" && !chiefPaused()) continue;
      const last = store.stateGet<number>(PROACTIVITY_LAST_KEY(bot.id));
      if (typeof last !== "number") {
        store.stateSet(PROACTIVITY_LAST_KEY(bot.id), now);
        continue;
      }
      if (now - last < settings.checkinIntervalHours * 3_600_000) continue;
      store.stateSet(PROACTIVITY_LAST_KEY(bot.id), now);
      const focuses = proactivity.focuses
        .map((focus, index) => `${index + 1}. Watch: ${focus.watch}\n   Look for: ${focus.lookFor}`)
        .join("\n");
      const text = [
        `[Proactive check for ${bot.name}]`,
        `This is an automatic check-in, not a new message from the user.`,
        `Look at what you can in this conversation for these focuses:`,
        focuses,
        `Tell the user only what genuinely matters, briefly. If nothing needs attention, say so in one line.`,
        `Do not act for the user without asking. Raise a needs-you item with bot_mode_needs_you only when their attention is genuinely needed.`,
      ].join("\n");
      try {
        await sendScheduledPrompt(bot.id, text);
        looks += 1;
      } catch (error) {
        bb.log.warn(`proactive check for "${bot.name}" (${bot.id}) skipped: ${errorMessage(error)}`);
      }
    }
    return looks;
  }

  async function tickChiefBrief(now = Date.now()): Promise<boolean> {
    const settings = store.getSettings();
    if (!settings.proactivityEnabled || !settings.chiefBriefEnabled) return false;
    if (chiefPaused()) return false;
    const chief = store.listBots().find((bot) => bot.isChief && !bot.archived);
    if (!chief) return false;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const parts = zonedDateTimeParts(now, timezone);
    if (parts.hour !== settings.briefHour) return false;
    if (!briefDayMatches(settings.briefDays, parts.weekday)) return false;
    const dateKey = zonedDateKey(now, timezone);
    if (store.stateGet<string>(CHIEF_BRIEF_LAST_KEY) === dateKey) return false;
    const openNeeds = store.listNeeds("open");
    const bots = store.listBots().filter((bot) => !bot.archived);
    const needsText = openNeeds.length === 0
      ? "No open needs-you items."
      : openNeeds
          .slice(0, 25)
          .map((item) => `- [${item.kind}] ${item.title}${item.detail ? ` — ${item.detail.slice(0, 300)}` : ""}`)
          .join("\n");
    const botsText = bots.map((bot) => `- ${bot.name}${bot.role ? ` (${bot.role})` : ""}`).join("\n");
    const text = [
      `[Scheduled morning brief for ${chief.name}]`,
      `This is an automatic morning brief, not a new message from the user.`,
      `Your Bots:\n${botsText}`,
      `Open needs-you items:\n${needsText}`,
      `Post one concise brief in this conversation: what needs the user today (most urgent first) and what their Bots are working on. Do not claim anything was approved or done by the user.`,
    ].join("\n\n");
    try {
      await sendScheduledPrompt(chief.id, text);
      store.stateSet(CHIEF_BRIEF_LAST_KEY, dateKey);
      recordChiefLook({
        id: `look_${randomUUID().replaceAll("-", "")}`,
        trigger: "brief",
        startedAt: now,
        finishedAt: Date.now(),
        bots: coveredBotIds().filter((botId) => botId !== chief.id),
        raised: [],
        note: "Morning brief posted.",
      });
      return true;
    } catch (error) {
      bb.log.warn(`morning brief for "${chief.name}" skipped: ${errorMessage(error)}`);
      return false;
    }
  }

  async function tickChiefLook(now = Date.now()): Promise<boolean> {
    const settings = store.getSettings();
    if (!settings.proactivityEnabled || chiefPaused()) return false;
    const chief = store.listBots().find((bot) => bot.isChief && !bot.archived);
    if (!chief) return false;
    const lastLookAt = store.stateGet<number>(CHIEF_LAST_LOOK_KEY);
    if (typeof lastLookAt !== "number") {
      store.stateSet(CHIEF_LAST_LOOK_KEY, now);
      return false;
    }
    if (now - lastLookAt < settings.checkinIntervalHours * 3_600_000) return false;
    try {
      await runChiefLook("schedule");
      return true;
    } catch (error) {
      bb.log.warn(`chief look for "${chief.name}" skipped: ${errorMessage(error)}`);
      return false;
    }
  }

  async function tickSchedules(now = Date.now()): Promise<{ routines: number; looks: number; brief: boolean }> {
    if (tickingSchedules) return { routines: 0, looks: 0, brief: false };
    tickingSchedules = true;
    try {
      const routines = await tickRoutines(now);
      const looks = await tickProactivity(now);
      const brief = await tickChiefBrief(now);
      await tickChiefLook(now);
      return { routines, looks, brief };
    } finally {
      tickingSchedules = false;
    }
  }

  // ---- Chief of Staff -------------------------------------------------------

  const CHIEF_PAUSED_KEY = "chief_paused";
  const CHIEF_LAST_LOOK_KEY = "chief_last_look_at";
  const CHIEF_LOOKS_KEY = "chief_looks";
  const CHIEF_HELD_BACK_KEY = "chief_held_back";
  const CHIEF_COVERAGE_KEY = "chief_coverage";
  const CHIEF_APPS_KEY = "chief_apps";
  const CHIEF_INSTRUCTIONS_KEY = "chief_instructions";
  const MAX_CHIEF_LOOKS = 100;
  const MAX_CHIEF_HELD_BACK = 100;

  type HeldBackStatus = "open" | "resolved" | "dismissed";
  interface StoredHeldBack {
    id: string;
    botId: string | null;
    threadId: string | null;
    kind: NeedsYouItem["kind"];
    urgency: NeedsYouItem["urgency"];
    title: string;
    detail: string;
    createdAt: number;
    raised: boolean;
    status: HeldBackStatus;
    needId: string | null;
  }

  function chiefCoverageFor(botId: string): ChiefCoverageEntry {
    const map = store.stateGet<Record<string, { covered?: boolean; route?: ChiefRoute }>>(CHIEF_COVERAGE_KEY) ?? {};
    const entry = map[botId];
    return {
      botId,
      covered: entry?.covered !== false,
      route: entry?.route === "chief" ? "chief" : "direct",
    };
  }

  function chiefBot(): Bot | null {
    return listBots().find((bot) => bot.isChief && !bot.archived) ?? null;
  }

  function chiefPaused(): boolean {
    return store.stateGet<boolean>(CHIEF_PAUSED_KEY) === true;
  }

  function coveredBotIds(): string[] {
    return listBots()
      .filter((bot) => !bot.archived && chiefCoverageFor(bot.id).covered)
      .map((bot) => bot.id);
  }

  function chiefAppEntries(): ChiefAppEntry[] {
    const map = store.stateGet<Record<string, boolean>>(CHIEF_APPS_KEY) ?? {};
    return apps.list({}).map((app) => ({ appId: app.id, title: app.title, enabled: map[app.id] !== false }));
  }

  function chiefInstructionState(): {
    current: string;
    version: number;
    versions: ChiefInstructionVersion[];
  } {
    const raw = store.stateGet<{
      current?: string;
      version?: number;
      versions?: ChiefInstructionVersion[];
    }>(CHIEF_INSTRUCTIONS_KEY);
    if (raw && typeof raw.current === "string" && Array.isArray(raw.versions) && raw.versions.length > 0) {
      const versions = raw.versions.map((entry) => chiefInstructionVersionSchema.parse(entry));
      const version =
        typeof raw.version === "number" && raw.version > 0
          ? raw.version
          : versions[versions.length - 1]!.version;
      return { current: raw.current, version, versions };
    }
    return {
      current: DEFAULT_CHIEF_INSTRUCTIONS,
      version: 1,
      versions: [{ version: 1, text: DEFAULT_CHIEF_INSTRUCTIONS, createdAt: Date.now(), note: "Default" }],
    };
  }

  function chiefLooks(): ChiefLook[] {
    return (store.stateGet<ChiefLook[]>(CHIEF_LOOKS_KEY) ?? []).map((look) => chiefLookSchema.parse(look));
  }

  function writeChiefLooks(looks: ChiefLook[]): void {
    store.stateSet(CHIEF_LOOKS_KEY, looks.slice(0, MAX_CHIEF_LOOKS));
  }

  function chiefHeldBackStored(): StoredHeldBack[] {
    return store.stateGet<StoredHeldBack[]>(CHIEF_HELD_BACK_KEY) ?? [];
  }

  function writeChiefHeldBack(items: StoredHeldBack[]): void {
    store.stateSet(CHIEF_HELD_BACK_KEY, items.slice(0, MAX_CHIEF_HELD_BACK));
  }

  function heldBackAsNeed(held: StoredHeldBack): NeedsYouItem {
    return {
      id: held.id,
      botId: held.botId,
      threadId: held.threadId,
      kind: held.kind,
      urgency: held.urgency,
      title: held.title,
      detail: held.detail,
      status: held.status,
      createdAt: held.createdAt,
      resolvedAt: held.status === "open" ? null : held.createdAt,
    };
  }

  function holdBackNeed(input: NeedsYouAddInput, botId: string): StoredHeldBack {
    const held: StoredHeldBack = {
      id: `held_${randomUUID().replaceAll("-", "")}`,
      botId,
      threadId: input.threadId ?? null,
      kind: input.kind,
      urgency: input.urgency ?? "today",
      title: input.title,
      detail: input.detail ?? "",
      createdAt: Date.now(),
      raised: false,
      status: "open",
      needId: null,
    };
    writeChiefHeldBack([held, ...chiefHeldBackStored()]);
    publish();
    return held;
  }

  function publicHeldBack(held: StoredHeldBack): ChiefHeldBackItem {
    return chiefHeldBackItemSchema.parse({
      id: held.id,
      botId: held.botId,
      kind: held.kind,
      title: held.title,
      detail: held.detail,
      createdAt: held.createdAt,
      raised: held.raised || held.needId !== null,
    });
  }

  function getChiefState(): ChiefState {
    const bots = listBots();
    const chief = bots.find((bot) => bot.isChief && !bot.archived) ?? null;
    const settings = store.getSettings();
    const instructions = chiefInstructionState();
    const lastLookAt = store.stateGet<number>(CHIEF_LAST_LOOK_KEY) ?? null;
    const paused = chiefPaused();
    return {
      botId: chief?.id ?? null,
      paused,
      intervalHours: settings.checkinIntervalHours,
      briefEnabled: settings.chiefBriefEnabled,
      briefHour: settings.briefHour,
      briefDays: settings.briefDays,
      lastLookAt,
      nextLookAt:
        paused || lastLookAt === null ? null : lastLookAt + settings.checkinIntervalHours * 3_600_000,
      coverage: bots.filter((bot) => !bot.isChief).map((bot) => chiefCoverageFor(bot.id)),
      apps: chiefAppEntries(),
      instructions: instructions.current,
      instructionVersion: instructions.version,
      instructionVersions: instructions.versions,
    };
  }

  function updateChiefSchedule(input: ChiefScheduleUpdateInput): ChiefState {
    if (input.paused !== undefined) store.stateSet(CHIEF_PAUSED_KEY, input.paused);
    const patch: Partial<BotModeSettings> = {};
    if (input.intervalHours !== undefined) patch.checkinIntervalHours = input.intervalHours;
    if (input.briefEnabled !== undefined) patch.chiefBriefEnabled = input.briefEnabled;
    if (input.briefHour !== undefined) patch.briefHour = input.briefHour;
    if (input.briefDays !== undefined) patch.briefDays = input.briefDays;
    if (Object.keys(patch).length > 0) store.updateSettings(patch);
    publish();
    return getChiefState();
  }

  function updateChiefCoverage(input: { bots: ChiefCoverageEntry[] }): ChiefState {
    const map = { ...(store.stateGet<Record<string, { covered: boolean; route: ChiefRoute }>>(CHIEF_COVERAGE_KEY) ?? {}) };
    for (const entry of input.bots) {
      const bot = store.requireBot(entry.botId);
      if (bot.isChief) throw new Error("The Chief of Staff cannot report to itself.");
      map[entry.botId] = { covered: entry.covered, route: entry.route };
    }
    store.stateSet(CHIEF_COVERAGE_KEY, map);
    publish();
    return getChiefState();
  }

  function updateChiefApps(input: { apps: Array<{ appId: string; enabled: boolean }> }): ChiefState {
    const known = new Set(apps.list({}).map((app) => app.id));
    const map = { ...(store.stateGet<Record<string, boolean>>(CHIEF_APPS_KEY) ?? {}) };
    for (const entry of input.apps) {
      if (!known.has(entry.appId)) throw new Error(`App not found: ${entry.appId}`);
      map[entry.appId] = entry.enabled;
    }
    store.stateSet(CHIEF_APPS_KEY, map);
    publish();
    return getChiefState();
  }

  function saveChiefInstructions(input: { text: string; note?: string }): ChiefState {
    const state = chiefInstructionState();
    const version = Math.max(0, ...state.versions.map((entry) => entry.version)) + 1;
    const note = input.note?.trim().slice(0, 200) || "Edited";
    store.stateSet(CHIEF_INSTRUCTIONS_KEY, {
      current: input.text,
      version,
      versions: [...state.versions, { version, text: input.text, createdAt: Date.now(), note }],
    });
    publish();
    return getChiefState();
  }

  function restoreChiefInstructions(version: number): ChiefState {
    const state = chiefInstructionState();
    const found = state.versions.find((entry) => entry.version === version);
    if (!found) throw new Error(`Instruction version not found: ${version}`);
    store.stateSet(CHIEF_INSTRUCTIONS_KEY, {
      current: found.text,
      version: found.version,
      versions: state.versions,
    });
    publish();
    return getChiefState();
  }

  function resetChiefInstructions(): ChiefState {
    return saveChiefInstructions({ text: DEFAULT_CHIEF_INSTRUCTIONS, note: "Reset to default" });
  }

  function chiefPrompt(trigger: ChiefLookTrigger): string {
    const chief = chiefBot();
    const bots = listBots().filter((bot) => !bot.archived && !bot.isChief && chiefCoverageFor(bot.id).covered);
    const botsText =
      bots
        .map((bot) => `- ${bot.name}${bot.role ? ` (${bot.role})` : ""} — id ${bot.id}, reports ${chiefCoverageFor(bot.id).route === "chief" ? "via you" : "directly"}`)
        .join("\n") || "- (no Bots covered)";
    const appsText = chiefAppEntries()
      .filter((app) => app.enabled)
      .map((app) => `- ${app.title}`)
      .join("\n") || "- (no apps watched)";
    const openNeeds = store.listNeeds("open");
    const needsText =
      openNeeds
        .slice(0, 25)
        .map((item) => `- [${item.urgency}/${item.kind}] ${item.title}${item.detail ? ` — ${item.detail.slice(0, 300)}` : ""}`)
        .join("\n") || "No open needs-you items.";
    const heldBack = chiefHeldBackStored().filter((item) => !item.raised && item.status === "open");
    const heldText =
      heldBack
        .slice(0, 25)
        .map((item) => `- ${item.title} (id ${item.id})`)
        .join("\n") || "Nothing held back.";
    const header =
      trigger === "brief"
        ? `[Scheduled morning brief for ${chief?.name ?? "the Chief of Staff"}]`
        : `[Chief of Staff look (${trigger}) for ${chief?.name ?? "the Chief of Staff"}]`;
    const closing =
      trigger === "brief"
        ? "Post one concise brief in this conversation: your read of the day, what needs the user with Now first, and what their Bots are working on. Do not claim anything was approved or done by the user."
        : "Post only what genuinely needs the user. Use bot_mode_manage_chief_of_staff with action raise_held_back to bring something held back to the user, and bot_mode_needs_you for anything new that needs their attention.";
    return [
      header,
      "This is an automatic Chief of Staff run, not a new message from the user.",
      `Your instructions:\n${chiefInstructionState().current}`,
      `Bots you cover:\n${botsText}`,
      `Apps you watch:\n${appsText}`,
      `Open needs-you items:\n${needsText}`,
      `Held back (not shown to the user):\n${heldText}`,
      closing,
    ].join("\n\n");
  }

  function recordChiefLook(look: ChiefLook): ChiefLook {
    writeChiefLooks([look, ...chiefLooks()]);
    store.stateSet(CHIEF_LAST_LOOK_KEY, look.startedAt);
    publish();
    return look;
  }

  async function runChiefLook(trigger: ChiefLookTrigger): Promise<ChiefLook> {
    const chief = chiefBot();
    if (!chief) throw new Error("No Chief of Staff bot is available.");
    const startedAt = Date.now();
    const look: ChiefLook = {
      id: `look_${randomUUID().replaceAll("-", "")}`,
      trigger,
      startedAt,
      finishedAt: null,
      bots: coveredBotIds().filter((botId) => botId !== chief.id),
      raised: [],
      note: "",
    };
    try {
      await sendScheduledPrompt(chief.id, chiefPrompt(trigger));
      look.finishedAt = Date.now();
      look.note = trigger === "brief" ? "Morning brief posted." : "Look asked for.";
      return recordChiefLook(look);
    } catch (error) {
      look.finishedAt = Date.now();
      look.note = `Look failed: ${errorMessage(error)}`.slice(0, 2000);
      recordChiefLook(look);
      throw error;
    }
  }

  function listChiefLooks(): ChiefLook[] {
    return chiefLooks();
  }

  function listChiefHeldBack(): ChiefHeldBackItem[] {
    return chiefHeldBackStored().map(publicHeldBack);
  }

  function raiseHeldBack(itemId: string): NeedsYouItem {
    const items = chiefHeldBackStored();
    const found = items.find((item) => item.id === itemId);
    if (!found) throw new Error(`Held-back item not found: ${itemId}`);
    if (found.needId) {
      const existing = store.getNeed(found.needId);
      if (existing) return existing;
    }
    const need = store.addNeed({
      ...(found.botId ? { botId: found.botId } : {}),
      ...(found.threadId ? { threadId: found.threadId } : {}),
      kind: found.kind,
      urgency: "now",
      title: found.title,
      detail: found.detail,
    });
    found.raised = true;
    found.needId = need.id;
    writeChiefHeldBack(items.map((item) => (item.id === itemId ? found : item)));
    publish();
    return need;
  }

  async function listChiefTasks(): Promise<ChiefTasks> {
    const open = store.listNeeds("open");
    const needsYou = [...open].sort(
      (a, b) => Number(b.urgency === "now") - Number(a.urgency === "now") || b.createdAt - a.createdAt,
    );
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const doneToday = store
      .listNeeds("resolved")
      .filter((item) => (item.resolvedAt ?? 0) >= startOfDay)
      .sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
    const covered = new Set(coveredBotIds());
    const beingHandled: ChiefTaskInFlight[] = [];
    try {
      const { bots } = await listBotsWithConversations();
      for (const bot of bots) {
        if (!covered.has(bot.id)) continue;
        for (const conversation of bot.conversations) {
          if (!conversation.busy) continue;
          beingHandled.push({
            botId: bot.id,
            botName: bot.name,
            threadId: conversation.threadId,
            title: conversation.title ?? null,
            busy: conversation.busy,
            status: conversation.status ?? null,
          });
        }
      }
    } catch (error) {
      bb.log.warn(`chief tasks could not inspect conversations: ${errorMessage(error)}`);
    }
    return { needsYou, beingHandled, doneToday };
  }

  function listChiefMade(): ChiefMadeOutput {
    const bots = listBots();
    const covered = new Set(coveredBotIds());
    const byId = new Map(bots.map((bot) => [bot.id, bot]));
    const { items } = artifacts.list({ view: "all", limit: 200, offset: 0 });
    return {
      items: items
        .filter((item) => {
          const botId = item.source.botId;
          return botId !== null && covered.has(botId);
        })
        .map((item) => ({
          artifactId: item.id,
          title: item.title,
          kind: item.kind,
          botId: item.source.botId,
          botName: item.source.botId ? byId.get(item.source.botId)?.name ?? null : null,
          updatedAt: item.updatedAt,
        })),
    };
  }

  function listActivity(input: ActivityListInput = {}): ActivityListOutput {
    const limit = Math.min(200, Math.max(1, input.limit ?? 100));
    const bots = listBots();
    const nameOf = (botId: string | null) => (botId ? bots.find((bot) => bot.id === botId)?.name ?? null : null);
    const entries: Array<{ item: ActivityItem; matches: Array<string | null> }> = [];
    const push = (
      kind: ActivityKind,
      id: string,
      at: number,
      botId: string | null,
      title: string,
      detail: string,
      threadId: string | null,
      matches?: Array<string | null>,
    ) => {
      entries.push({
        item: { id, kind, at, botId, botName: nameOf(botId), title, detail, threadId },
        matches: matches ?? [botId],
      });
    };

    for (const item of store.listNeeds()) {
      push(
        item.kind === "approval" ? "approval" : "needs-you",
        `need:${item.id}`,
        item.resolvedAt ?? item.createdAt,
        item.botId,
        item.title,
        `${item.kind} · ${item.urgency} · ${item.status}`,
        item.threadId,
      );
    }
    for (const review of store.listReviews({ limit: 200 })) {
      push(
        "review",
        `rev:${review.id}`,
        review.createdAt,
        review.reviewerBotId,
        `Reviewed ${nameOf(review.workerBotId) ?? review.workerBotId}: ${review.verdict}`,
        review.notes.slice(0, 400),
        review.threadId,
        [review.reviewerBotId, review.workerBotId],
      );
    }
    for (const message of store.listMessages(200)) {
      push(
        "message",
        `msg:${message.id}`,
        message.createdAt,
        message.fromBotId,
        `Message to ${nameOf(message.toBotId) ?? message.toBotId}`,
        message.body.slice(0, 300),
        message.toThreadId,
        [message.fromBotId, message.toBotId],
      );
    }
    for (const artifact of artifacts.list({ view: "all", limit: 200, offset: 0 }).items) {
      const authorBot = artifact.author.kind === "bot" ? artifact.author.id : null;
      push(
        "artifact",
        `art:${artifact.id}:${artifact.currentVersion}`,
        artifact.updatedAt,
        artifact.source.botId ?? authorBot,
        `Made ${artifact.title}`,
        `${artifact.kind} · version ${artifact.currentVersion}`,
        artifact.source.threadId,
      );
    }
    for (const routine of listRoutines()) {
      for (const run of readRoutineRuns(routine.id)) {
        push(
          "routine",
          `run:${run.id}`,
          run.finishedAt ?? run.startedAt,
          routine.botId,
          `Routine ${routine.name}: ${run.status}`,
          run.error ?? "",
          run.threadId,
        );
      }
    }
    const chief = bots.find((bot) => bot.isChief) ?? null;
    for (const look of chiefLooks()) {
      push(
        "look",
        `look:${look.id}`,
        look.startedAt,
        chief?.id ?? null,
        `Look: ${look.trigger}`,
        look.note || `${look.bots.length} ${look.bots.length === 1 ? "Bot" : "Bots"}`,
        null,
      );
    }

    return {
      items: entries
        .filter((entry) => !input.botId || entry.matches.includes(input.botId))
        .sort((a, b) => b.item.at - a.item.at || a.item.id.localeCompare(b.item.id))
        .slice(0, limit)
        .map((entry) => entry.item),
    };
  }

  async function recordReview(input: RecordReviewInput): Promise<ReviewRecordResult> {
    const reviewer = store.requireBot(input.reviewerBotId);
    const worker = store.requireBot(input.workerBotId);
    const actualOwner = await resolveOwner(input.threadId);
    if (actualOwner !== worker.id) {
      throw new Error(
        `Conversation ${input.threadId} belongs to ${actualOwner ?? "no bot"}, not worker bot ${worker.name} (${worker.id}).`,
      );
    }
    const review = store.addReview({
      reviewerBotId: reviewer.id,
      workerBotId: worker.id,
      threadId: input.threadId,
      verdict: input.verdict,
      notes: input.notes,
    });
    publish();
    let notification: ReviewRecordResult["notification"] = { requested: false, notified: false };
    if (input.notifyWorker) {
      try {
        const body = reviewNotificationBody(reviewer, worker, review, input.notes);
        const framedText = frameBotMessage({
          senderBot: { id: reviewer.id, name: reviewer.name },
          senderThreadId: input.reviewerThreadId ?? null,
          body,
          kind: "review",
        });
        const result = await deliverBotMessage({
          fromBotId: reviewer.id,
          fromThreadId: input.reviewerThreadId ?? null,
          recipient: worker,
          threadId: input.threadId,
          kind: "review",
          body,
          framedText,
        });
        notification = { requested: true, notified: true, delivery: result.delivery };
      } catch (error) {
        notification = { requested: true, notified: false, error: errorMessage(error) };
      }
    }
    return { review, notification };
  }

  function listReviews(input: { workerBotId?: string; threadId?: string; limit: number }): Review[] {
    return store.listReviews(input);
  }

  function listMessages(limit: number): BotMessage[] {
    return store.listMessages(limit);
  }

  return {
    publish,
    artifacts,
    apps,
    ensureChief,
    listBots,
    getBot,
    createBot,
    updateBot,
    removeBot,
    listBotTemplates,
    duplicateBot,
    getBotConversations,
    listAcpAgents,
    setAcpAgentEnabled,
    getSnapshot,
    bindThread,
    moveConversation,
    unbindThread,
    setMainThread,
    forgetThread,
    resolveOwner,
    rememberLink,
    startThread,
    hideVisibleThreads,
    searchConversations,
    promptPreview,
    listBotsWithConversations,
    readThread,
    senderFromThread,
    sendBotMessage,
    addNeed,
    listNeeds,
    resolveNeed,
    getProactivity,
    setProactivity,
    getSettings,
    updateSettings,
    getChiefState,
    updateChiefSchedule,
    updateChiefCoverage,
    updateChiefApps,
    saveChiefInstructions,
    restoreChiefInstructions,
    resetChiefInstructions,
    runChiefLook,
    listChiefLooks,
    listChiefHeldBack,
    raiseHeldBack,
    listChiefTasks,
    listChiefMade,
    listActivity,
    listRoutines,
    createRoutine,
    updateRoutine,
    deleteRoutine,
    setRoutineEnabled,
    listRoutineRuns,
    runRoutine,
    tickSchedules,
    recordReview,
    listReviews,
    listMessages,
    refreshMemory,
    refreshSkills,
    agentConfigurationForBot,
    memoryStatus,
    listMemories,
    createMemory,
    updateMemory,
    deleteMemory,
    importMemories,
    listMemoryProjects,
    listMemorySources,
    addMemorySource,
    syncMemorySource,
    setMemorySourceEnabled,
    removeMemorySource,
    getBotMemories,
    rememberPersonalFact,
    saveObservedMemory,
    manageMemory,
    skillStatus,
    listSkills,
    getSkill,
    createSkill,
    updateSkill,
    deleteSkill,
    listBotSkills,
    readBotSkill,
    writeBotSkill,
  };
}

export type BotModeService = ReturnType<typeof createBotModeService>;
