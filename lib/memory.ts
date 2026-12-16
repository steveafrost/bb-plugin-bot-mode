import { randomUUID } from "node:crypto";
import type {
  MemoryCreateInput,
  MemoryFormedBy,
  MemoryImportInput,
  MemoryItem,
  MemoryListInput,
  MemoryProject,
  MemoryReviewState,
  MemoryScope,
  MemorySource,
  MemorySourceAddInput,
  MemorySourceSyncStatus,
  MemoryStatus,
  MemoryUpdateInput,
} from "../contract";
import {
  BasicMemoryClient,
  BasicMemoryError,
  memoryDisabled,
  type BmFoundNote,
} from "./basic-memory";

export const MEMORY_ROOT = "bot-mode";
const SHARED_DIR = `${MEMORY_ROOT}/shared`;
const BOTS_DIR = `${MEMORY_ROOT}/bots`;
const SOURCES_DIR = `${MEMORY_ROOT}/sources`;
const MAX_TITLE_CHARS = 80;
const MAX_IMPORT_ITEMS = 200;
const CONTENT_MAX_CHARS = 6000;

const MEMORY_FIELDS = [
  "memory_id",
  "formed_by",
  "review_state",
  "enabled",
  "bot_id",
  "scope",
  "source_app",
  "provenance",
  "observed_at",
  "created_at",
  "updated_at",
  "edited",
];

const SOURCE_FIELDS = [
  "source_id",
  "project",
  "bot_id",
  "enabled",
  "sync_status",
  "last_sync_at",
  "imported",
  "created_at",
  "updated_at",
];

export const MEMORY_IMPORT_PROMPT = [
  "List the facts you remember about me, one per line, in plain sentences.",
  "Include preferences, people, projects, routines and decisions you have recorded.",
  "Do not add commentary or numbering. Paste the list back into OpenBot's Memory import.",
].join(" ");

export type MemoryCreateRecord = MemoryCreateInput & {
  formedBy?: MemoryFormedBy;
  reviewState?: MemoryReviewState;
  sourceApp?: string | null;
  provenance?: string;
};

export type MemoryBackendStatus = Omit<MemoryStatus, "prompt">;

export interface MemoryStore {
  status(): Promise<MemoryBackendStatus>;
  list(input: MemoryListInput): Promise<{
    items: MemoryItem[];
    total: number;
    page: number;
    pageSize: number;
    hasMore: boolean;
  }>;
  all(): Promise<MemoryItem[]>;
  search(query: string): Promise<MemoryItem[]>;
  create(input: MemoryCreateRecord): Promise<MemoryItem>;
  update(input: MemoryUpdateInput): Promise<MemoryItem>;
  remove(id: string): Promise<{ ok: true; id: string }>;
  importMemories(input: MemoryImportInput): Promise<{ imported: MemoryItem[]; skipped: number }>;
  listProjects(): Promise<MemoryProject[]>;
  listSources(botId?: string): Promise<MemorySource[]>;
  addSource(input: MemorySourceAddInput): Promise<MemorySource>;
  syncSource(id: string): Promise<MemorySource>;
  setSourceEnabled(id: string, enabled: boolean): Promise<MemorySource>;
  removeSource(id: string): Promise<{ ok: true; id: string }>;
}

function safeSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "item";
}

function newMemoryId(): string {
  return `mem_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

function newSourceId(): string {
  return `src_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

function memoryFilePath(id: string, scope: MemoryScope, botId: string | null): string {
  if (scope === "bot" && botId) {
    return `${BOTS_DIR}/${safeSegment(botId)}/${safeSegment(id)}.md`;
  }
  return `${SHARED_DIR}/${safeSegment(id)}.md`;
}

function deriveTitle(content: string): string {
  const line = content
    .trim()
    .split(/\r?\n/)
    .find((candidate) => candidate.trim().length > 0);
  const clean = (line ?? "Memory").replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_TITLE_CHARS) return clean || "Memory";
  return `${clean.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "yes") return true;
  if (value === "false" || value === "no") return false;
  return fallback;
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function isMemoryPath(filePath: string): boolean {
  return filePath.startsWith(`${SHARED_DIR}/`) || filePath.startsWith(`${BOTS_DIR}/`);
}

function isSourcePath(filePath: string): boolean {
  return filePath.startsWith(`${SOURCES_DIR}/`);
}

function itemFromNote(
  note: BmFoundNote,
  contentByPath: Map<string, string>,
  fallbackContent: string | null = null,
): MemoryItem {
  const fields = note.fields;
  const scope: MemoryScope = note.filePath.startsWith(`${BOTS_DIR}/`) ? "bot" : "shared";
  const fallbackId = note.filePath.split("/").pop()?.replace(/\.md$/i, "") ?? "";
  const id = asString(fields.memory_id) || fallbackId;
  const formedByRaw = asString(fields.formed_by);
  const formedBy = formedByRaw === "bot" || formedByRaw === "import" ? formedByRaw : "person";
  const reviewRaw = asString(fields.review_state);
  const reviewState = reviewRaw === "unreviewed" ? "unreviewed" : "confirmed";
  const updatedAt =
    asString(fields.updated_at) || note.updatedAt || new Date().toISOString();
  return {
    id,
    filePath: note.filePath,
    permalink: note.permalink,
    title: note.title || deriveTitle(contentByPath.get(note.filePath) ?? fallbackContent ?? ""),
    content: (contentByPath.get(note.filePath) ?? fallbackContent ?? "").trimEnd(),
    scope,
    botId: scope === "bot" ? asNullableString(fields.bot_id) : null,
    formedBy,
    reviewState,
    enabled: asBoolean(fields.enabled, true),
    edited: asBoolean(fields.edited, false),
    sourceApp: asNullableString(fields.source_app),
    provenance: asString(fields.provenance),
    observedAt: asNullableString(fields.observed_at),
    createdAt: asNullableString(fields.created_at),
    updatedAt,
  };
}

function sourceFromNote(note: BmFoundNote): MemorySource {
  const fields = note.fields;
  const fallbackId = note.filePath.split("/").pop()?.replace(/\.md$/i, "") ?? "";
  const statusRaw = asString(fields.sync_status);
  const syncStatus: MemorySourceSyncStatus =
    statusRaw === "idle" || statusRaw === "running" || statusRaw === "succeeded" || statusRaw === "error"
      ? statusRaw
      : "idle";
  const updatedAt = asString(fields.updated_at) || note.updatedAt || new Date().toISOString();
  return {
    id: asString(fields.source_id) || fallbackId,
    filePath: note.filePath,
    title: note.title || asString(fields.project) || "Memory source",
    project: asString(fields.project),
    botId: asString(fields.bot_id),
    enabled: asBoolean(fields.enabled, true),
    syncStatus,
    lastSyncAt: asNullableString(fields.last_sync_at),
    imported: Math.max(0, Math.round(asNumber(fields.imported, 0))),
    createdAt: asNullableString(fields.created_at),
    updatedAt,
  };
}

function memoryMetadata(item: MemoryItem): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    source: "bot-mode",
    memory_id: item.id,
    scope: item.scope,
    formed_by: item.formedBy,
    review_state: item.reviewState,
    enabled: item.enabled,
    updated_at: item.updatedAt,
  };
  if (item.scope === "bot" && item.botId) metadata.bot_id = item.botId;
  if (item.sourceApp) metadata.source_app = item.sourceApp;
  if (item.provenance) metadata.provenance = item.provenance;
  if (item.observedAt) metadata.observed_at = item.observedAt;
  if (item.createdAt) metadata.created_at = item.createdAt;
  if (item.edited) metadata.edited = true;
  return metadata;
}

function sourceMetadata(source: MemorySource): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    source: "bot-mode",
    source_kind: "memory-source",
    source_id: source.id,
    project: source.project,
    bot_id: source.botId,
    enabled: source.enabled,
    sync_status: source.syncStatus,
    imported: source.imported,
    updated_at: source.updatedAt,
  };
  if (source.lastSyncAt) metadata.last_sync_at = source.lastSyncAt;
  if (source.createdAt) metadata.created_at = source.createdAt;
  return metadata;
}

function compareUpdatedDesc(a: { updatedAt: string }, b: { updatedAt: string }): number {
  const at = Date.parse(a.updatedAt);
  const bt = Date.parse(b.updatedAt);
  if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return bt - at;
  return b.updatedAt.localeCompare(a.updatedAt);
}

function matchesListFilters(item: MemoryItem, input: MemoryListInput): boolean {
  if (input.scope && item.scope !== input.scope) return false;
  if (input.botId !== undefined && item.botId !== input.botId) return false;
  if (input.reviewState && item.reviewState !== input.reviewState) return false;
  if (input.enabled !== undefined && item.enabled !== input.enabled) return false;
  return true;
}

/** Parse pasted memories list into clean facts; bullet markers and empties are dropped. */
export function parseImportedMemories(text: string): { lines: string[]; skipped: number } {
  const seen = new Set<string>();
  const lines: string[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const cleaned = raw
      .trim()
      .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
      .trim();
    if (!cleaned) continue;
    if (cleaned.length > CONTENT_MAX_CHARS || lines.length >= MAX_IMPORT_ITEMS) {
      skipped += 1;
      continue;
    }
    const key = cleaned.toLowerCase();
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    lines.push(cleaned);
  }
  return { lines, skipped };
}

/** Basic Memory-backed memory store shared by the Memory page and every Bot. */
export class BasicMemoryStore implements MemoryStore {
  private readonly client: BasicMemoryClient;
  private readonly now: () => Date;

  constructor(client: BasicMemoryClient, now: () => Date = () => new Date()) {
    this.client = client;
    this.now = now;
  }

  private async readAllMemories(): Promise<{
    notes: BmFoundNote[];
    contentByPath: Map<string, string>;
  }> {
    const found = await this.client.findNotes(MEMORY_ROOT, {
      filters: { source: "bot-mode" },
      fields: MEMORY_FIELDS,
    });
    const notes = found.filter((note) => isMemoryPath(note.filePath));
    const contentByPath = new Map<string, string>();
    if (notes.length === 0) return { notes, contentByPath };
    try {
      const searched = await this.client.searchNotes("", { path: MEMORY_ROOT });
      for (const result of searched) contentByPath.set(result.filePath, result.content);
    } catch {
      // Search is a convenience for content; missing entries are read below.
    }
    for (const note of notes) {
      if (contentByPath.has(note.filePath)) continue;
      try {
        const read = await this.client.readNote(note.filePath);
        contentByPath.set(note.filePath, read.content);
      } catch {
        contentByPath.set(note.filePath, "");
      }
    }
    return { notes, contentByPath };
  }

  async all(): Promise<MemoryItem[]> {
    const { notes, contentByPath } = await this.readAllMemories();
    return notes
      .map((note) => itemFromNote(note, contentByPath))
      .sort(compareUpdatedDesc);
  }

  async search(query: string): Promise<MemoryItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return this.all();
    const [found, searched] = await Promise.all([
      this.client.findNotes(MEMORY_ROOT, {
        filters: { source: "bot-mode" },
        fields: MEMORY_FIELDS,
      }),
      this.client.searchNotes(trimmed, { path: MEMORY_ROOT }),
    ]);
    const notesByPath = new Map(
      found.filter((note) => isMemoryPath(note.filePath)).map((note) => [note.filePath, note]),
    );
    const contentByPath = new Map(searched.map((result) => [result.filePath, result.content]));
    const items: MemoryItem[] = [];
    for (const result of searched) {
      const note = notesByPath.get(result.filePath);
      if (!note) continue;
      items.push(itemFromNote(note, contentByPath, result.content));
    }
    return items;
  }

  async list(input: MemoryListInput): Promise<{
    items: MemoryItem[];
    total: number;
    page: number;
    pageSize: number;
    hasMore: boolean;
  }> {
    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, input.pageSize ?? 50));
    const query = input.query?.trim() ?? "";
    const items = (query ? await this.search(query) : await this.all()).filter((item) =>
      matchesListFilters(item, input),
    );
    const start = (page - 1) * pageSize;
    const slice = items.slice(start, start + pageSize);
    return {
      items: slice,
      total: items.length,
      page,
      pageSize,
      hasMore: start + slice.length < items.length,
    };
  }

  private async writeMemory(item: MemoryItem, overwrite: boolean): Promise<MemoryItem> {
    const tags = ["bot-mode", "memory", item.scope === "bot" ? "bot-memory" : "shared-memory"];
    await this.client.writeNote({
      filePath: item.filePath,
      title: deriveTitle(item.content),
      content: item.content,
      noteType: "memory",
      tags,
      metadata: memoryMetadata(item),
      overwrite,
    });
    return item;
  }

  async create(input: MemoryCreateRecord): Promise<MemoryItem> {
    const scope: MemoryScope = input.scope ?? "shared";
    const botId = scope === "bot" ? input.botId ?? null : null;
    if (scope === "bot" && !botId) throw new BasicMemoryError("A Bot is required for a Bot memory.");
    const content = input.content.trim();
    if (!content) throw new BasicMemoryError("Memory content cannot be empty.");
    const now = this.now().toISOString();
    const id = newMemoryId();
    const item: MemoryItem = {
      id,
      filePath: memoryFilePath(id, scope, botId),
      permalink: "",
      title: deriveTitle(content),
      content,
      scope,
      botId,
      formedBy: input.formedBy ?? "person",
      reviewState: input.reviewState ?? "confirmed",
      enabled: true,
      edited: false,
      sourceApp: input.sourceApp ?? null,
      provenance: input.provenance ?? "",
      observedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const written = await this.writeMemory(item, false);
    const read = await this.client.readNote(item.filePath);
    return { ...written, permalink: read.permalink };
  }

  async update(input: MemoryUpdateInput): Promise<MemoryItem> {
    const items = await this.all();
    const existing = items.find((item) => item.id === input.id);
    if (!existing) throw new BasicMemoryError(`Memory not found: ${input.id}`);
    const content = input.content?.trim() ?? existing.content;
    const next: MemoryItem = {
      ...existing,
      content,
      title: deriveTitle(content),
      enabled: input.enabled ?? existing.enabled,
      reviewState: input.reviewState ?? existing.reviewState,
      edited: input.content !== undefined && content !== existing.content ? true : existing.edited,
      updatedAt: this.now().toISOString(),
    };
    await this.writeMemory(next, true);
    return next;
  }

  async remove(id: string): Promise<{ ok: true; id: string }> {
    const items = await this.all();
    const existing = items.find((item) => item.id === id);
    if (!existing) throw new BasicMemoryError(`Memory not found: ${id}`);
    await this.client.deleteNote(existing.filePath);
    return { ok: true, id };
  }

  async importMemories(input: MemoryImportInput): Promise<{ imported: MemoryItem[]; skipped: number }> {
    const { lines, skipped } = parseImportedMemories(input.text);
    const sourceApp = input.sourceApp?.trim() || "another assistant";
    const scope: MemoryScope = input.botId ? "bot" : "shared";
    const imported: MemoryItem[] = [];
    for (const line of lines) {
      const item = await this.create({
        content: line,
        scope,
        botId: input.botId ?? null,
        formedBy: "import",
        reviewState: "confirmed",
        sourceApp,
        provenance: `Imported from ${sourceApp}`,
      });
      imported.push(item);
    }
    return { imported, skipped };
  }

  async listProjects(): Promise<MemoryProject[]> {
    const projects = await this.client.listProjects();
    return projects.map((project) => ({
      name: project.name,
      permalink: project.permalink,
      localPath: project.localPath,
      isDefault: project.isDefault,
    }));
  }

  private async readSources(): Promise<Array<{ note: BmFoundNote; source: MemorySource }>> {
    const found = await this.client.findNotes(SOURCES_DIR, {
      filters: { source: "bot-mode", source_kind: "memory-source" },
      fields: SOURCE_FIELDS,
    });
    return found
      .filter((note) => isSourcePath(note.filePath))
      .map((note) => ({ note, source: sourceFromNote(note) }))
      .sort((a, b) => compareUpdatedDesc(b.source, a.source));
  }

  async listSources(botId?: string): Promise<MemorySource[]> {
    const rows = await this.readSources();
    return rows
      .map((row) => row.source)
      .filter((source) => (botId ? source.botId === botId : true));
  }

  private async writeSource(source: MemorySource, overwrite: boolean): Promise<MemorySource> {
    await this.client.writeNote({
      filePath: source.filePath,
      title: source.title,
      content: `Facts read from the Basic Memory project "${source.project}" for this Bot.`,
      noteType: "memory-source",
      tags: ["bot-mode", "memory-source"],
      metadata: sourceMetadata(source),
      overwrite,
    });
    return source;
  }

  async addSource(input: MemorySourceAddInput): Promise<MemorySource> {
    const projectName = input.project.trim();
    const projects = await this.client.listProjects();
    if (!projects.some((project) => project.name === projectName || project.permalink === projectName)) {
      throw new BasicMemoryError(`Basic Memory project not found: ${projectName}`);
    }
    const existing = await this.listSources(input.botId);
    const duplicate = existing.find((source) => source.project === projectName);
    if (duplicate) return duplicate;
    const now = this.now().toISOString();
    const id = newSourceId();
    const source: MemorySource = {
      id,
      filePath: `${SOURCES_DIR}/${safeSegment(id)}.md`,
      title: input.title?.trim() || `Basic Memory: ${projectName}`,
      project: projectName,
      botId: input.botId,
      enabled: true,
      syncStatus: "idle",
      lastSyncAt: null,
      imported: 0,
      createdAt: now,
      updatedAt: now,
    };
    return this.writeSource(source, false);
  }

  async syncSource(id: string): Promise<MemorySource> {
    const rows = await this.readSources();
    const row = rows.find((candidate) => candidate.source.id === id);
    if (!row) throw new BasicMemoryError(`Memory source not found: ${id}`);
    const existing = row.source;
    const now = this.now().toISOString();
    try {
      const imported = await this.client.projectTotal(existing.project);
      const next: MemorySource = {
        ...existing,
        syncStatus: "succeeded",
        lastSyncAt: now,
        imported,
        updatedAt: now,
      };
      await this.writeSource(next, true);
      return next;
    } catch (error) {
      const failed: MemorySource = {
        ...existing,
        syncStatus: "error",
        updatedAt: now,
      };
      try {
        await this.writeSource(failed, true);
      } catch {
        // Keep the original error rather than a follow-up write failure.
      }
      throw error;
    }
  }

  async setSourceEnabled(id: string, enabled: boolean): Promise<MemorySource> {
    const rows = await this.readSources();
    const row = rows.find((candidate) => candidate.source.id === id);
    if (!row) throw new BasicMemoryError(`Memory source not found: ${id}`);
    const next: MemorySource = {
      ...row.source,
      enabled,
      updatedAt: this.now().toISOString(),
    };
    await this.writeSource(next, true);
    return next;
  }

  async removeSource(id: string): Promise<{ ok: true; id: string }> {
    const rows = await this.readSources();
    const row = rows.find((candidate) => candidate.source.id === id);
    if (!row) throw new BasicMemoryError(`Memory source not found: ${id}`);
    await this.client.deleteNote(row.source.filePath);
    return { ok: true, id };
  }

  async status(): Promise<MemoryBackendStatus> {
    try {
      const version = await this.client.version();
      const projects = await this.client.listProjects();
      const found = projects.some(
        (project) => project.name === this.client.project || project.permalink === this.client.project,
      );
      if (!found) {
        return {
          available: false,
          bin: this.client.bin,
          project: this.client.project,
          version,
          error: `Basic Memory project "${this.client.project}" was not found.`,
        };
      }
      return {
        available: true,
        bin: this.client.bin,
        project: this.client.project,
        version,
        error: null,
      };
    } catch (error) {
      return {
        available: false,
        bin: this.client.bin,
        project: this.client.project,
        version: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

class DisabledMemoryStore implements MemoryStore {
  private fail(): never {
    throw new BasicMemoryError("Memory is turned off on this machine (BOT_MODE_BM_DISABLED).");
  }
  async status(): Promise<MemoryBackendStatus> {
    return {
      available: false,
      bin: "",
      project: "",
      version: null,
      error: "Memory is turned off on this machine (BOT_MODE_BM_DISABLED).",
    };
  }
  async list(): Promise<{ items: MemoryItem[]; total: number; page: number; pageSize: number; hasMore: boolean }> {
    return { items: [], total: 0, page: 1, pageSize: 50, hasMore: false };
  }
  async all(): Promise<MemoryItem[]> {
    return [];
  }
  async search(): Promise<MemoryItem[]> {
    return [];
  }
  async create(): Promise<MemoryItem> {
    return this.fail();
  }
  async update(): Promise<MemoryItem> {
    return this.fail();
  }
  async remove(): Promise<{ ok: true; id: string }> {
    return this.fail();
  }
  async importMemories(): Promise<{ imported: MemoryItem[]; skipped: number }> {
    return this.fail();
  }
  async listProjects(): Promise<MemoryProject[]> {
    return [];
  }
  async listSources(): Promise<MemorySource[]> {
    return [];
  }
  async addSource(): Promise<MemorySource> {
    return this.fail();
  }
  async syncSource(): Promise<MemorySource> {
    return this.fail();
  }
  async setSourceEnabled(): Promise<MemorySource> {
    return this.fail();
  }
  async removeSource(): Promise<{ ok: true; id: string }> {
    return this.fail();
  }
}

export function createMemoryStore(): MemoryStore {
  if (memoryDisabled()) return new DisabledMemoryStore();
  return new BasicMemoryStore(new BasicMemoryClient());
}

export { BasicMemoryError };
