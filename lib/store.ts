import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  DEFAULT_BOT_MODE_SETTINGS,
  DEFAULT_PROACTIVITY,
  botModeSettingsSchema,
  proactivitySchema,
  type Bot,
  type BotCreateInput,
  type BotMessage,
  type BotMessageKind,
  type BotMessageStatus,
  type BotModeSettings,
  type NeedsYouAddInput,
  type NeedsYouItem,
  type NeedsYouKind,
  type NeedsYouStatus,
  type NeedsYouUrgency,
  type Proactivity,
  type Review,
  type ThreadBinding,
} from "../contract";
import {
  DEFAULT_CHIEF_AVATAR,
  DEFAULT_CHIEF_INSTRUCTIONS,
  DEFAULT_CHIEF_NAME,
  DEFAULT_CHIEF_ROLE,
} from "./bot-instructions";

/**
 * Append-only migration statements. `bb.storage.migrate` records a hash of each
 * applied statement in `_bb_migrations`; never edit a statement that has shipped
 * — add a new statement at the end instead.
 */
export const BOT_MODE_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS bots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    avatar TEXT,
    memory TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL,
    is_chief INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS bots_one_chief ON bots(is_chief) WHERE is_chief = 1`,
  `CREATE TABLE IF NOT EXISTS bot_threads (
    thread_id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    is_main INTEGER NOT NULL DEFAULT 0,
    bound_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS bot_threads_by_bot ON bot_threads(bot_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS bot_threads_one_main ON bot_threads(bot_id) WHERE is_main = 1`,
  `CREATE TABLE IF NOT EXISTS thread_links (
    thread_id TEXT PRIMARY KEY,
    parent_thread_id TEXT,
    source_thread_id TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bot_starts (
    token TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bot_state (
    key TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS needs_you (
    id TEXT PRIMARY KEY,
    bot_id TEXT,
    thread_id TEXT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS needs_you_by_status ON needs_you(status, created_at)`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    reviewer_bot_id TEXT NOT NULL,
    worker_bot_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    verdict TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS reviews_by_worker ON reviews(worker_bot_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS reviews_by_thread ON reviews(thread_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS bot_messages (
    id TEXT PRIMARY KEY,
    from_bot_id TEXT,
    to_bot_id TEXT NOT NULL,
    from_thread_id TEXT,
    to_thread_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS bot_messages_by_created ON bot_messages(created_at)`,
  `ALTER TABLE bots ADD COLUMN agent_provider_id TEXT`,
  `ALTER TABLE bots ADD COLUMN agent_model TEXT`,
  `CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'private',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_by_kind TEXT NOT NULL DEFAULT 'person',
    created_by_id TEXT,
    created_by_name TEXT,
    source_thread_id TEXT,
    source_bot_id TEXT,
    current_version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS artifacts_by_updated ON artifacts(updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS artifact_versions (
    artifact_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    author_kind TEXT NOT NULL DEFAULT 'person',
    author_id TEXT,
    author_name TEXT,
    note TEXT,
    restored_from INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (artifact_id, version)
  )`,
  `CREATE TABLE IF NOT EXISTS artifact_comments (
    id TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL,
    version INTEGER,
    parent_id TEXT,
    author_kind TEXT NOT NULL DEFAULT 'person',
    author_id TEXT,
    author_name TEXT,
    body TEXT NOT NULL,
    quote TEXT,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS artifact_comments_by_artifact ON artifact_comments(artifact_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS artifact_grants (
    artifact_id TEXT NOT NULL,
    who TEXT NOT NULL,
    role TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'member',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (artifact_id, who)
  )`,
  `CREATE TABLE IF NOT EXISTS apps (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    vendor TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    headers_json TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    tools_json TEXT NOT NULL DEFAULT '[]',
    skipped_tools_json TEXT NOT NULL DEFAULT '[]',
    tools_refreshed_at INTEGER,
    last_error TEXT,
    source TEXT NOT NULL DEFAULT 'custom',
    server_name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS apps_one_server_name ON apps(server_name)`,
  `ALTER TABLE bots ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE apps ADD COLUMN bot_ids_json TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE needs_you ADD COLUMN urgency TEXT NOT NULL DEFAULT 'today'`,
] as const;

export interface ThreadLink {
  parentThreadId: string | null;
  sourceThreadId: string | null;
}

export interface PendingStart {
  token: string;
  botId: string;
  createdAt: number;
}

export interface StoredBinding extends ThreadBinding {
  boundAt: number;
}

export interface BotRowInput {
  name: string;
  role: string;
  instructions: string;
  avatar: string | null;
  memory: string;
  order: number;
  pinned: boolean;
  isChief: boolean;
  archived: boolean;
  agentProviderId: string | null;
  agentModel: string | null;
}

function nextTimestamp(previous?: number): number {
  const now = Date.now();
  return previous === undefined ? now : Math.max(now, previous + 1);
}

function newBotId(): string {
  return `bot_${randomUUID().replaceAll("-", "")}`;
}

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function createBotStore(bb: BbPluginApi) {
  const db = bb.storage.database();
  bb.storage.migrate(db, [...BOT_MODE_MIGRATIONS]);

  const botColumns = `id, name, role, instructions, avatar, memory, sort_order AS sortOrder, pinned, is_chief AS isChief, archived, agent_provider_id AS agentProviderId, agent_model AS agentModel, created_at AS createdAt, updated_at AS updatedAt`;
  interface BotDbRow {
    id: string;
    name: string;
    role: string;
    instructions: string;
    avatar: string | null;
    memory: string;
    sortOrder: number;
    pinned: number;
    isChief: number;
    archived: number;
    agentProviderId: string | null;
    agentModel: string | null;
    createdAt: number;
    updatedAt: number;
  }
  const toBot = (row: BotDbRow): Bot => ({
    id: row.id,
    name: row.name,
    role: row.role,
    instructions: row.instructions,
    avatar: row.avatar,
    memory: row.memory,
    order: row.sortOrder,
    pinned: row.pinned === 1,
    isChief: row.isChief === 1,
    archived: row.archived === 1,
    agentProviderId: row.agentProviderId,
    agentModel: row.agentModel,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

  const getBot = (id: string): Bot | null => {
    const row = db.prepare(`SELECT ${botColumns} FROM bots WHERE id = ?`).get(id) as BotDbRow | undefined;
    return row ? toBot(row) : null;
  };
  const requireBot = (id: string): Bot => {
    const bot = getBot(id);
    if (!bot) throw new Error(`Bot not found: ${id}`);
    return bot;
  };
  const listBots = (): Bot[] =>
    (db.prepare(`SELECT ${botColumns} FROM bots ORDER BY sort_order ASC, created_at ASC, id ASC`).all() as BotDbRow[]).map(toBot);
  const nextOrder = (): number => {
    const row = db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM bots").get() as { next: number };
    return row.next;
  };

  function insertBot(input: BotRowInput): Bot {
    const createdAt = Date.now();
    const bot: Bot = {
      id: newBotId(),
      name: input.name,
      role: input.role,
      instructions: input.instructions,
      avatar: input.avatar,
      memory: input.memory,
      order: input.order,
      pinned: input.pinned,
      isChief: input.isChief,
      archived: input.archived,
      agentProviderId: input.agentProviderId,
      agentModel: input.agentModel,
      createdAt,
      updatedAt: createdAt,
    };
    if (bot.isChief) {
      db.prepare("UPDATE bots SET is_chief = 0, updated_at = ? WHERE is_chief = 1").run(nextTimestamp());
    }
    db.prepare(
      `INSERT INTO bots (id, name, role, instructions, avatar, memory, sort_order, pinned, is_chief, archived, agent_provider_id, agent_model, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      bot.id,
      bot.name,
      bot.role,
      bot.instructions,
      bot.avatar,
      bot.memory,
      bot.order,
      bot.pinned ? 1 : 0,
      bot.isChief ? 1 : 0,
      bot.archived ? 1 : 0,
      bot.agentProviderId,
      bot.agentModel,
      bot.createdAt,
      bot.updatedAt,
    );
    return bot;
  }

  function createBot(input: BotCreateInput): Bot {
    return db.transaction(() => {
      const order = nextOrder();
      return insertBot({
        name: input.name,
        role: input.role,
        instructions: input.instructions,
        avatar: input.avatar,
        memory: input.memory,
        order,
        pinned: input.pinned,
        isChief: false,
        archived: false,
        agentProviderId: input.agentProviderId,
        agentModel: input.agentModel,
      });
    })();
  }

  function updateBot(
    botId: string,
    patch: Partial<
      Pick<
        Bot,
        "name" | "role" | "instructions" | "avatar" | "memory" | "order" | "pinned" | "isChief" | "archived" | "agentProviderId" | "agentModel"
      >
    >,
  ): Bot {
    return db.transaction(() => {
      const current = requireBot(botId);
      const nextIsChief = patch.isChief ?? current.isChief;
      const nextArchived = patch.archived ?? current.archived;
      if (current.isChief && patch.isChief === false && nextIsChief === false) {
        throw new Error("Choose another bot as Chief of Staff before stepping down from Chief of Staff.");
      }
      if (nextIsChief && nextArchived) {
        throw new Error("An archived bot cannot be Chief of Staff. Restore the bot first.");
      }
      if (current.isChief && nextArchived && nextIsChief) {
        throw new Error("Choose another bot as Chief of Staff before archiving this bot.");
      }
      const updatedAt = nextTimestamp(current.updatedAt);
      if (nextIsChief && !current.isChief) {
        db.prepare("UPDATE bots SET is_chief = 0, updated_at = ? WHERE is_chief = 1").run(updatedAt);
      }
      const next: Bot = {
        ...current,
        ...patch,
        pinned: patch.pinned ?? current.pinned,
        isChief: nextIsChief,
        archived: nextArchived,
        updatedAt,
      };
      db.prepare(
        `UPDATE bots SET name = ?, role = ?, instructions = ?, avatar = ?, memory = ?, sort_order = ?, pinned = ?, is_chief = ?, archived = ?, agent_provider_id = ?, agent_model = ?, updated_at = ? WHERE id = ?`,
      ).run(
        next.name,
        next.role,
        next.instructions,
        next.avatar,
        next.memory,
        next.order,
        next.pinned ? 1 : 0,
        next.isChief ? 1 : 0,
        next.archived ? 1 : 0,
        next.agentProviderId,
        next.agentModel,
        next.updatedAt,
        botId,
      );
      return next;
    })();
  }

  function removeBot(botId: string): { bot: Bot; unboundThreadIds: string[] } {
    return db.transaction(() => {
      const bot = requireBot(botId);
      if (bot.isChief) throw new Error("Cannot remove the Chief of Staff. Make another bot Chief of Staff first.");
      const unboundThreadIds = (db.prepare("SELECT thread_id AS threadId FROM bot_threads WHERE bot_id = ? ORDER BY thread_id").all(botId) as { threadId: string }[]).map((row) => row.threadId);
      db.prepare("DELETE FROM bot_threads WHERE bot_id = ?").run(botId);
      db.prepare("DELETE FROM bot_state WHERE key = ?").run(`proactivity:${botId}`);
      db.prepare("DELETE FROM bots WHERE id = ?").run(botId);
      return { bot, unboundThreadIds };
    })();
  }

  function ensureChief(): Bot {
    return db.transaction(() => {
      const existing = db.prepare(`SELECT ${botColumns} FROM bots WHERE is_chief = 1 LIMIT 1`).get() as BotDbRow | undefined;
      if (existing) return toBot(existing);
      return insertBot({
        name: DEFAULT_CHIEF_NAME,
        role: DEFAULT_CHIEF_ROLE,
        instructions: DEFAULT_CHIEF_INSTRUCTIONS,
        avatar: DEFAULT_CHIEF_AVATAR,
        memory: "",
        order: nextOrder(),
        pinned: false,
        isChief: true,
        archived: false,
        agentProviderId: null,
        agentModel: null,
      });
    })();
  }

  // ---- Thread bindings -----------------------------------------------------

  interface BindingDbRow {
    threadId: string;
    botId: string;
    isMain: number;
    boundAt: number;
  }
  const getStoredBinding = (threadId: string): StoredBinding | null => {
    const row = db
      .prepare("SELECT thread_id AS threadId, bot_id AS botId, is_main AS isMain, bound_at AS boundAt FROM bot_threads WHERE thread_id = ?")
      .get(threadId) as BindingDbRow | undefined;
    return row ? { threadId: row.threadId, botId: row.botId, isMain: row.isMain === 1, boundAt: row.boundAt } : null;
  };
  const binding = (threadId: string): ThreadBinding | null => {
    const stored = getStoredBinding(threadId);
    return stored ? { threadId: stored.threadId, botId: stored.botId, isMain: stored.isMain } : null;
  };
  const owner = (threadId: string): string | null => {
    const row = db.prepare("SELECT bot_id AS botId FROM bot_threads WHERE thread_id = ?").get(threadId) as { botId: string } | undefined;
    return row?.botId ?? null;
  };
  const bindings = (): ThreadBinding[] =>
    (db.prepare("SELECT thread_id AS threadId, bot_id AS botId, is_main AS isMain FROM bot_threads ORDER BY bound_at ASC, thread_id ASC").all() as { threadId: string; botId: string; isMain: number }[]).map(
      (row) => ({ threadId: row.threadId, botId: row.botId, isMain: row.isMain === 1 }),
    );
  const bindingsForBot = (botId: string): StoredBinding[] =>
    (db.prepare("SELECT thread_id AS threadId, bot_id AS botId, is_main AS isMain, bound_at AS boundAt FROM bot_threads WHERE bot_id = ? ORDER BY bound_at ASC, thread_id ASC").all(botId) as BindingDbRow[]).map(
      (row) => ({ threadId: row.threadId, botId: row.botId, isMain: row.isMain === 1, boundAt: row.boundAt }),
    );
  const mainThreadId = (botId: string): string | null => {
    const row = db.prepare("SELECT thread_id AS threadId FROM bot_threads WHERE bot_id = ? AND is_main = 1 LIMIT 1").get(botId) as { threadId: string } | undefined;
    return row?.threadId ?? null;
  };

  function bind(threadId: string, botId: string, options: { isMain?: boolean } = {}): ThreadBinding {
    return db.transaction(() => {
      requireBot(botId);
      const existing = getStoredBinding(threadId);
      const targetIsMain =
        options.isMain !== undefined
          ? options.isMain
          : existing && existing.botId === botId
            ? existing.isMain
            : mainThreadId(botId) === null;
      if (targetIsMain) {
        db.prepare("UPDATE bot_threads SET is_main = 0 WHERE bot_id = ? AND thread_id <> ?").run(botId, threadId);
      }
      const boundAt = existing && existing.botId === botId ? existing.boundAt : Date.now();
      db.prepare(
        `INSERT INTO bot_threads (thread_id, bot_id, is_main, bound_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET bot_id = excluded.bot_id, is_main = excluded.is_main, bound_at = excluded.bound_at`,
      ).run(threadId, botId, targetIsMain ? 1 : 0, boundAt);
      return { threadId, botId, isMain: targetIsMain };
    })();
  }

  function setMain(threadId: string): ThreadBinding {
    return db.transaction(() => {
      const existing = getStoredBinding(threadId);
      if (!existing) throw new Error(`Conversation is not bound to a bot: ${threadId}`);
      db.prepare("UPDATE bot_threads SET is_main = 0 WHERE bot_id = ? AND thread_id <> ?").run(existing.botId, threadId);
      db.prepare("UPDATE bot_threads SET is_main = 1 WHERE thread_id = ?").run(threadId);
      return { threadId, botId: existing.botId, isMain: true };
    })();
  }

  function unbind(threadId: string): boolean {
    const result = db.prepare("DELETE FROM bot_threads WHERE thread_id = ?").run(threadId);
    return result.changes > 0;
  }

  // ---- Thread ancestry cache ----------------------------------------------

  function rememberLink(threadId: string, parentThreadId: string | null, sourceThreadId: string | null): void {
    db.prepare(
      `INSERT INTO thread_links (thread_id, parent_thread_id, source_thread_id, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(thread_id) DO UPDATE SET parent_thread_id = excluded.parent_thread_id, source_thread_id = excluded.source_thread_id, updated_at = excluded.updated_at`,
    ).run(threadId, parentThreadId, sourceThreadId, Date.now());
  }

  function getLink(threadId: string): ThreadLink | undefined {
    const row = db
      .prepare("SELECT parent_thread_id AS parentThreadId, source_thread_id AS sourceThreadId FROM thread_links WHERE thread_id = ?")
      .get(threadId) as ThreadLink | undefined;
    return row ? { parentThreadId: row.parentThreadId ?? null, sourceThreadId: row.sourceThreadId ?? null } : undefined;
  }

  /**
   * Synchronous, side-effect-free owner lookup backed by the thread_links cache.
   * Explicit bot_threads bindings always win; otherwise walk parent/source edges
   * nearest-first. Safe to call from bb.agents.configure (never awaits, never writes).
   */
  function cachedOwner(
    threadId: string,
    contextEdges?: ThreadLink,
  ): string | null {
    const direct = owner(threadId);
    if (direct && getBot(direct)) return direct;
    const queue: ThreadLink[] = [];
    if (contextEdges) queue.push(contextEdges);
    const persistedSeed = getLink(threadId);
    if (persistedSeed && (!contextEdges || persistedSeed.parentThreadId !== contextEdges.parentThreadId || persistedSeed.sourceThreadId !== contextEdges.sourceThreadId)) {
      queue.push(persistedSeed);
    }
    const visited = new Set<string>([threadId]);
    while (queue.length > 0) {
      const link = queue.shift()!;
      for (const ancestor of [link.parentThreadId, link.sourceThreadId]) {
        if (!ancestor || visited.has(ancestor)) continue;
        visited.add(ancestor);
        const ancestorOwner = owner(ancestor);
        if (ancestorOwner && getBot(ancestorOwner)) return ancestorOwner;
        const ancestorLink = getLink(ancestor);
        if (ancestorLink) queue.push(ancestorLink);
      }
    }
    return null;
  }

  // ---- Pending starts ------------------------------------------------------

  function stageStart(token: string, botId: string): void {
    requireBot(botId);
    db.prepare("INSERT INTO bot_starts (token, bot_id, created_at) VALUES (?, ?, ?)").run(token, botId, Date.now());
  }
  function pendingStart(token: string): PendingStart | null {
    const row = db.prepare("SELECT token, bot_id AS botId, created_at AS createdAt FROM bot_starts WHERE token = ?").get(token) as PendingStart | undefined;
    return row ?? null;
  }
  function cancelStart(token: string): void {
    db.prepare("DELETE FROM bot_starts WHERE token = ?").run(token);
  }
  function finishStart(token: string, threadId: string): ThreadBinding | null {
    const start = pendingStart(token);
    if (!start) return null;
    const result = bind(threadId, start.botId);
    cancelStart(token);
    return result;
  }

  // ---- Key/value state -----------------------------------------------------

  function stateGet<T>(key: string): T | null {
    const row = db.prepare("SELECT data FROM bot_state WHERE key = ?").get(key) as { data: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.data) as T;
    } catch {
      return null;
    }
  }
  function stateSet(key: string, value: unknown): void {
    db.prepare(
      `INSERT INTO bot_state (key, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).run(key, JSON.stringify(value), Date.now());
  }

  function getSettings(): BotModeSettings {
    const raw = asObject(stateGet<unknown>("settings"));
    if (!raw) return { ...DEFAULT_BOT_MODE_SETTINGS };
    const parsed = botModeSettingsSchema.safeParse({ ...DEFAULT_BOT_MODE_SETTINGS, ...raw });
    return parsed.success ? parsed.data : { ...DEFAULT_BOT_MODE_SETTINGS };
  }
  function updateSettings(patch: Partial<BotModeSettings>): BotModeSettings {
    const next = botModeSettingsSchema.parse({ ...getSettings(), ...patch });
    stateSet("settings", next);
    return next;
  }

  function getProactivity(botId: string): Proactivity {
    requireBot(botId);
    const raw = stateGet<unknown>(`proactivity:${botId}`);
    const parsed = proactivitySchema.safeParse(raw ?? DEFAULT_PROACTIVITY);
    return parsed.success ? parsed.data : { ...DEFAULT_PROACTIVITY, focuses: [] };
  }
  function setProactivity(botId: string, value: Proactivity): Proactivity {
    requireBot(botId);
    const next = proactivitySchema.parse(value);
    stateSet(`proactivity:${botId}`, next);
    return next;
  }

  // ---- Needs-you -----------------------------------------------------------

  interface NeedsYouDbRow {
    id: string;
    botId: string | null;
    threadId: string | null;
    kind: NeedsYouKind;
    urgency: NeedsYouUrgency;
    title: string;
    detail: string;
    status: NeedsYouStatus;
    createdAt: number;
    resolvedAt: number | null;
  }
  const needColumns = `id, bot_id AS botId, thread_id AS threadId, kind, urgency, title, detail, status, created_at AS createdAt, resolved_at AS resolvedAt`;
  function addNeed(input: NeedsYouAddInput): NeedsYouItem {
    if (input.botId) requireBot(input.botId);
    const item: NeedsYouItem = {
      id: newId("need"),
      botId: input.botId ?? null,
      threadId: input.threadId ?? null,
      kind: input.kind,
      urgency: input.urgency ?? "today",
      title: input.title,
      detail: input.detail ?? "",
      status: "open",
      createdAt: Date.now(),
      resolvedAt: null,
    };
    db.prepare(
      `INSERT INTO needs_you (id, bot_id, thread_id, kind, urgency, title, detail, status, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(item.id, item.botId, item.threadId, item.kind, item.urgency, item.title, item.detail, item.status, item.createdAt, item.resolvedAt);
    return item;
  }
  function listNeeds(status?: NeedsYouStatus): NeedsYouItem[] {
    const rows = status
      ? (db.prepare(`SELECT ${needColumns} FROM needs_you WHERE status = ? ORDER BY created_at DESC, rowid DESC`).all(status) as NeedsYouDbRow[])
      : (db.prepare(`SELECT ${needColumns} FROM needs_you ORDER BY created_at DESC, rowid DESC`).all() as NeedsYouDbRow[]);
    return rows.map((row) => ({ ...row, resolvedAt: row.resolvedAt ?? null }));
  }
  function getNeed(id: string): NeedsYouItem | null {
    const row = db.prepare(`SELECT ${needColumns} FROM needs_you WHERE id = ?`).get(id) as NeedsYouDbRow | undefined;
    return row ? { ...row, resolvedAt: row.resolvedAt ?? null } : null;
  }
  function resolveNeed(id: string, status: "resolved" | "dismissed"): NeedsYouItem {
    const existing = getNeed(id);
    if (!existing) throw new Error(`Needs-you item not found: ${id}`);
    if (existing.status !== "open") {
      if (existing.status === status) return existing;
      throw new Error(`Needs-you item ${id} is already ${existing.status}.`);
    }
    const resolvedAt = Date.now();
    db.prepare("UPDATE needs_you SET status = ?, resolved_at = ? WHERE id = ?").run(status, resolvedAt, id);
    const updated = getNeed(id);
    if (!updated) throw new Error(`Needs-you item not found: ${id}`);
    return updated;
  }
  function openNeedsCount(): number {
    const row = db.prepare("SELECT COUNT(*) AS count FROM needs_you WHERE status = 'open'").get() as { count: number };
    return row.count;
  }

  // ---- Reviews -------------------------------------------------------------

  function addReview(input: {
    reviewerBotId: string;
    workerBotId: string;
    threadId: string;
    verdict: string;
    notes: string;
  }): Review {
    const review: Review = {
      id: newId("rev"),
      reviewerBotId: input.reviewerBotId,
      workerBotId: input.workerBotId,
      threadId: input.threadId,
      verdict: input.verdict,
      notes: input.notes,
      createdAt: Date.now(),
    };
    db.prepare(
      "INSERT INTO reviews (id, reviewer_bot_id, worker_bot_id, thread_id, verdict, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(review.id, review.reviewerBotId, review.workerBotId, review.threadId, review.verdict, review.notes, review.createdAt);
    return review;
  }
  function listReviews(filter: { workerBotId?: string; threadId?: string; limit: number }): Review[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.workerBotId) {
      where.push("worker_bot_id = ?");
      params.push(filter.workerBotId);
    }
    if (filter.threadId) {
      where.push("thread_id = ?");
      params.push(filter.threadId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    return db
      .prepare(
        `SELECT id, reviewer_bot_id AS reviewerBotId, worker_bot_id AS workerBotId, thread_id AS threadId, verdict, notes, created_at AS createdAt
         FROM reviews ${clause} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...params, filter.limit) as Review[];
  }

  // ---- Bot message audit log ----------------------------------------------

  interface MessageDbRow {
    id: string;
    fromBotId: string | null;
    toBotId: string;
    fromThreadId: string | null;
    toThreadId: string;
    kind: BotMessageKind;
    body: string;
    status: BotMessageStatus;
    createdAt: number;
  }
  const messageColumns = `id, from_bot_id AS fromBotId, to_bot_id AS toBotId, from_thread_id AS fromThreadId, to_thread_id AS toThreadId, kind, body, status, created_at AS createdAt`;
  function logMessage(input: {
    fromBotId: string | null;
    toBotId: string;
    fromThreadId: string | null;
    toThreadId: string;
    kind: BotMessageKind;
    body: string;
    status: BotMessageStatus;
  }): BotMessage {
    const message: BotMessage = {
      id: newId("msg"),
      fromBotId: input.fromBotId,
      toBotId: input.toBotId,
      fromThreadId: input.fromThreadId,
      toThreadId: input.toThreadId,
      kind: input.kind,
      body: input.body,
      status: input.status,
      createdAt: Date.now(),
    };
    db.prepare(
      "INSERT INTO bot_messages (id, from_bot_id, to_bot_id, from_thread_id, to_thread_id, kind, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      message.id,
      message.fromBotId,
      message.toBotId,
      message.fromThreadId,
      message.toThreadId,
      message.kind,
      message.body,
      message.status,
      message.createdAt,
    );
    return message;
  }
  function updateMessageStatus(id: string, status: BotMessageStatus): BotMessage {
    db.prepare("UPDATE bot_messages SET status = ? WHERE id = ?").run(status, id);
    const row = db.prepare(`SELECT ${messageColumns} FROM bot_messages WHERE id = ?`).get(id) as MessageDbRow | undefined;
    if (!row) throw new Error(`Bot message not found: ${id}`);
    return { ...row };
  }
  function getMessage(id: string): BotMessage | null {
    const row = db.prepare(`SELECT ${messageColumns} FROM bot_messages WHERE id = ?`).get(id) as MessageDbRow | undefined;
    return row ? { ...row } : null;
  }
  function listMessages(limit: number): BotMessage[] {
    return db.prepare(`SELECT ${messageColumns} FROM bot_messages ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(limit) as BotMessage[];
  }

  return {
    db,
    getBot,
    requireBot,
    listBots,
    createBot,
    updateBot,
    removeBot,
    ensureChief,
    binding,
    owner,
    bindings,
    bindingsForBot,
    mainThreadId,
    bind,
    setMain,
    unbind,
    rememberLink,
    getLink,
    cachedOwner,
    stageStart,
    pendingStart,
    cancelStart,
    finishStart,
    stateGet,
    stateSet,
    getSettings,
    updateSettings,
    getProactivity,
    setProactivity,
    addNeed,
    listNeeds,
    getNeed,
    resolveNeed,
    openNeedsCount,
    addReview,
    listReviews,
    logMessage,
    updateMessageStatus,
    getMessage,
    listMessages,
  };
}

export type BotStore = ReturnType<typeof createBotStore>;
