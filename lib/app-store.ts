import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

type Db = Database.Database;

export interface AppRow {
  id: string;
  title: string;
  url: string;
  vendor: string;
  summary: string;
  headersJson: string;
  enabled: boolean;
  toolsJson: string;
  skippedToolsJson: string;
  botIdsJson: string;
  toolsRefreshedAt: number | null;
  lastError: string | null;
  source: string;
  serverName: string;
  createdAt: number;
  updatedAt: number;
}

export interface AppCreateRecord {
  id: string;
  title: string;
  url: string;
  vendor: string;
  summary: string;
  headersJson: string;
  enabled: boolean;
  toolsJson: string;
  skippedToolsJson: string;
  botIdsJson: string;
  toolsRefreshedAt: number | null;
  lastError: string | null;
  source: string;
  serverName: string;
}

export interface AppUpdateRecord {
  title?: string;
  url?: string;
  vendor?: string;
  summary?: string;
  headersJson?: string;
  enabled?: boolean;
  toolsJson?: string;
  skippedToolsJson?: string;
  botIdsJson?: string;
  toolsRefreshedAt?: number | null;
  lastError?: string | null;
}

interface AppDbRow {
  id: string;
  title: string;
  url: string;
  vendor: string;
  summary: string;
  headers_json: string;
  enabled: number;
  tools_json: string;
  skipped_tools_json: string;
  bot_ids_json: string;
  tools_refreshed_at: number | null;
  last_error: string | null;
  source: string;
  server_name: string;
  created_at: number;
  updated_at: number;
}

const APP_COLUMNS = `id, title, url, vendor, summary, headers_json, enabled, tools_json,
  skipped_tools_json, bot_ids_json, tools_refreshed_at, last_error, source, server_name, created_at, updated_at`;

function toApp(row: AppDbRow): AppRow {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    vendor: row.vendor,
    summary: row.summary,
    headersJson: row.headers_json,
    enabled: row.enabled === 1,
    toolsJson: row.tools_json,
    skippedToolsJson: row.skipped_tools_json,
    botIdsJson: row.bot_ids_json,
    toolsRefreshedAt: row.tools_refreshed_at,
    lastError: row.last_error,
    source: row.source,
    serverName: row.server_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function newAppId(): string {
  return `app_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
}

export function newAppServerName(id: string): string {
  return `app_${id.replace(/[^a-zA-Z0-9]/g, "").slice(-12)}`;
}

export function createAppStore(db: Db) {
  const getRow = (id: string): AppRow | null => {
    const row = db.prepare(`SELECT ${APP_COLUMNS} FROM apps WHERE id = ?`).get(id) as AppDbRow | undefined;
    return row ? toApp(row) : null;
  };

  const requireRow = (id: string): AppRow => {
    const row = getRow(id);
    if (!row) throw new Error(`App not found: ${id}`);
    return row;
  };

  const list = (search?: string): AppRow[] => {
    const query = search?.trim();
    if (!query) {
      return (
        db.prepare(`SELECT ${APP_COLUMNS} FROM apps ORDER BY title COLLATE NOCASE ASC, id ASC`).all() as AppDbRow[]
      ).map(toApp);
    }
    const pattern = `%${escapeLike(query)}%`;
    return (
      db
        .prepare(
          `SELECT ${APP_COLUMNS} FROM apps
           WHERE title LIKE ? ESCAPE '\\' OR vendor LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\'
           ORDER BY title COLLATE NOCASE ASC, id ASC`,
        )
        .all(pattern, pattern, pattern, pattern) as AppDbRow[]
    ).map(toApp);
  };

  const create = (record: AppCreateRecord): AppRow => {
    const now = Date.now();
    db.prepare(
      `INSERT INTO apps (id, title, url, vendor, summary, headers_json, enabled, tools_json,
         skipped_tools_json, bot_ids_json, tools_refreshed_at, last_error, source, server_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.id,
      record.title,
      record.url,
      record.vendor,
      record.summary,
      record.headersJson,
      record.enabled ? 1 : 0,
      record.toolsJson,
      record.skippedToolsJson,
      record.botIdsJson,
      record.toolsRefreshedAt,
      record.lastError,
      record.source,
      record.serverName,
      now,
      now,
    );
    return requireRow(record.id);
  };

  const update = (id: string, patch: AppUpdateRecord): AppRow => {
    const existing = requireRow(id);
    const next = {
      title: patch.title ?? existing.title,
      url: patch.url ?? existing.url,
      vendor: patch.vendor ?? existing.vendor,
      summary: patch.summary ?? existing.summary,
      headers_json: patch.headersJson ?? existing.headersJson,
      enabled: (patch.enabled ?? existing.enabled) ? 1 : 0,
      tools_json: patch.toolsJson ?? existing.toolsJson,
      skipped_tools_json: patch.skippedToolsJson ?? existing.skippedToolsJson,
      bot_ids_json: patch.botIdsJson ?? existing.botIdsJson,
      tools_refreshed_at:
        patch.toolsRefreshedAt !== undefined ? patch.toolsRefreshedAt : existing.toolsRefreshedAt,
      last_error: patch.lastError !== undefined ? patch.lastError : existing.lastError,
      updated_at: Math.max(Date.now(), existing.updatedAt + 1),
    };
    db.prepare(
      `UPDATE apps SET title = ?, url = ?, vendor = ?, summary = ?, headers_json = ?, enabled = ?,
         tools_json = ?, skipped_tools_json = ?, bot_ids_json = ?, tools_refreshed_at = ?, last_error = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      next.title,
      next.url,
      next.vendor,
      next.summary,
      next.headers_json,
      next.enabled,
      next.tools_json,
      next.skipped_tools_json,
      next.bot_ids_json,
      next.tools_refreshed_at,
      next.last_error,
      next.updated_at,
      id,
    );
    return requireRow(id);
  };

  const remove = (id: string): boolean => {
    const result = db.prepare("DELETE FROM apps WHERE id = ?").run(id);
    return result.changes > 0;
  };

  return { getRow, requireRow, list, create, update, remove };
}

export type AppStore = ReturnType<typeof createAppStore>;
