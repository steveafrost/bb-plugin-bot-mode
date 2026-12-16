import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type {
  ArtifactAuthor,
  ArtifactComment,
  ArtifactGrant,
  ArtifactKind,
  ArtifactListInput,
  ArtifactSummary,
  ArtifactVersion,
  ArtifactVersionEntry,
  ArtifactVisibility,
} from "../contract";

type Db = Database.Database;
type JsonRecord = Record<string, unknown>;

export interface ArtifactAuthorInput {
  kind: "person" | "bot";
  id: string | null;
  name: string | null;
}

export interface ArtifactSourceInput {
  threadId: string | null;
  botId: string | null;
}

export interface ArtifactVersionInput {
  content: JsonRecord;
  author: ArtifactAuthorInput;
  note: string | null;
  restoredFrom?: number | null;
}

export interface ArtifactCreateRecord {
  title: string;
  kind: ArtifactKind;
  content: JsonRecord;
  author: ArtifactAuthorInput;
  source: ArtifactSourceInput;
  note: string | null;
}

export interface ArtifactRow {
  id: string;
  title: string;
  kind: ArtifactKind;
  visibility: ArtifactVisibility;
  pinned: number;
  authorKind: "person" | "bot";
  authorId: string | null;
  authorName: string | null;
  sourceThreadId: string | null;
  sourceBotId: string | null;
  currentVersion: number;
  createdAt: number;
  updatedAt: number;
}

interface SummaryRow extends ArtifactRow {
  versionCount: number;
}

interface VersionRow {
  artifactId: string;
  version: number;
  content: string;
  authorKind: "person" | "bot";
  authorId: string | null;
  authorName: string | null;
  note: string | null;
  restoredFrom: number | null;
  createdAt: number;
}

interface CommentRow {
  id: string;
  artifactId: string;
  version: number | null;
  parentId: string | null;
  authorKind: "person" | "bot";
  authorId: string | null;
  authorName: string | null;
  body: string;
  quote: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

interface GrantRow {
  who: string;
  role: "viewer" | "editor";
  kind: "member" | "team" | "invited";
}

const SUMMARY_COLUMNS = `a.id, a.title, a.kind, a.visibility, a.pinned,
  a.created_by_kind AS authorKind, a.created_by_id AS authorId, a.created_by_name AS authorName,
  a.source_thread_id AS sourceThreadId, a.source_bot_id AS sourceBotId,
  a.current_version AS currentVersion, a.created_at AS createdAt, a.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM artifact_versions v WHERE v.artifact_id = a.id) AS versionCount`;

const VERSION_COLUMNS = `v.artifact_id AS artifactId, v.version, v.content,
  v.author_kind AS authorKind, v.author_id AS authorId, v.author_name AS authorName,
  v.note, v.restored_from AS restoredFrom, v.created_at AS createdAt`;

const COMMENT_COLUMNS = `id, artifact_id AS artifactId, version, parent_id AS parentId,
  author_kind AS authorKind, author_id AS authorId, author_name AS authorName,
  body, quote, created_at AS createdAt, resolved_at AS resolvedAt`;

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

function authorOf(row: { authorKind: "person" | "bot"; authorId: string | null; authorName: string | null }): ArtifactAuthor {
  return { kind: row.authorKind, id: row.authorId, name: row.authorName };
}

function parseContent(text: string): JsonRecord {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
  } catch {
    return {};
  }
}

function toSummary(row: SummaryRow): ArtifactSummary {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    visibility: row.visibility,
    pinned: row.pinned === 1,
    author: authorOf(row),
    source: { threadId: row.sourceThreadId, botId: row.sourceBotId },
    currentVersion: row.currentVersion,
    versionCount: row.versionCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toVersion(row: VersionRow, currentVersion: number): ArtifactVersion {
  return {
    artifactId: row.artifactId,
    version: row.version,
    content: parseContent(row.content),
    author: authorOf(row),
    note: row.note,
    restoredFrom: row.restoredFrom,
    current: row.version === currentVersion,
    createdAt: row.createdAt,
  };
}

function toComment(row: CommentRow): ArtifactComment {
  return {
    id: row.id,
    artifactId: row.artifactId,
    version: row.version,
    parentId: row.parentId,
    author: authorOf(row),
    body: row.body,
    quote: row.quote,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function createArtifactStore(db: Db) {
  const getRow = (id: string): ArtifactRow | null => {
    const row = db
      .prepare(
        `SELECT a.id, a.title, a.kind, a.visibility, a.pinned,
          a.created_by_kind AS authorKind, a.created_by_id AS authorId, a.created_by_name AS authorName,
          a.source_thread_id AS sourceThreadId, a.source_bot_id AS sourceBotId,
          a.current_version AS currentVersion, a.created_at AS createdAt, a.updated_at AS updatedAt
         FROM artifacts a WHERE a.id = ?`,
      )
      .get(id) as ArtifactRow | undefined;
    return row ?? null;
  };

  const getSummary = (id: string): ArtifactSummary | null => {
    const row = db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM artifacts a WHERE a.id = ?`).get(id) as SummaryRow | undefined;
    return row ? toSummary(row) : null;
  };

  const requireSummary = (id: string): ArtifactSummary => {
    const summary = getSummary(id);
    if (!summary) throw new Error(`Artifact not found: ${id}`);
    return summary;
  };

  const requireRow = (id: string): ArtifactRow => {
    const row = getRow(id);
    if (!row) throw new Error(`Artifact not found: ${id}`);
    return row;
  };

  const list = (input: ArtifactListInput): { items: ArtifactSummary[]; total: number } => {
    const where: string[] = [];
    const params: unknown[] = [];
    if (input.search) {
      where.push("a.title LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(input.search)}%`);
    }
    if (input.kind) {
      where.push("a.kind = ?");
      params.push(input.kind);
    }
    if (input.view === "pinned") where.push("a.pinned = 1");
    if (input.view === "shared") where.push("1 = 0");
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM artifacts a ${clause}`).get(...params) as { count: number };
    const rows = db
      .prepare(`SELECT ${SUMMARY_COLUMNS} FROM artifacts a ${clause} ORDER BY a.updated_at DESC, a.rowid DESC LIMIT ? OFFSET ?`)
      .all(...params, input.limit, input.offset) as SummaryRow[];
    return { items: rows.map(toSummary), total: totalRow.count };
  };

  const listVersions = (artifactId: string): ArtifactVersionEntry[] => {
    const row = requireRow(artifactId);
    const rows = db
      .prepare(`SELECT ${VERSION_COLUMNS} FROM artifact_versions v WHERE v.artifact_id = ? ORDER BY v.version DESC`)
      .all(artifactId) as VersionRow[];
    return rows.map((entry) => {
      const version = toVersion(entry, row.currentVersion);
      return {
        version: version.version,
        author: version.author,
        note: version.note,
        restoredFrom: version.restoredFrom,
        current: version.current,
        createdAt: version.createdAt,
      };
    });
  };

  const getVersion = (artifactId: string, version?: number): ArtifactVersion => {
    const row = requireRow(artifactId);
    const wanted = version ?? row.currentVersion;
    const entry = db
      .prepare(`SELECT ${VERSION_COLUMNS} FROM artifact_versions v WHERE v.artifact_id = ? AND v.version = ?`)
      .get(artifactId, wanted) as VersionRow | undefined;
    if (!entry) throw new Error(`Artifact version not found: ${artifactId} v${wanted}`);
    return toVersion(entry, row.currentVersion);
  };

  const create = (input: ArtifactCreateRecord): ArtifactSummary => {
    return db.transaction(() => {
      const id = newId("art");
      const now = Date.now();
      db.prepare(
        `INSERT INTO artifacts (id, title, kind, visibility, pinned, created_by_kind, created_by_id, created_by_name, source_thread_id, source_bot_id, current_version, created_at, updated_at)
         VALUES (?, ?, ?, 'private', 0, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).run(
        id,
        input.title,
        input.kind,
        input.author.kind,
        input.author.id,
        input.author.name,
        input.source.threadId,
        input.source.botId,
        now,
        now,
      );
      db.prepare(
        `INSERT INTO artifact_versions (artifact_id, version, content, author_kind, author_id, author_name, note, restored_from, created_at)
         VALUES (?, 1, ?, ?, ?, ?, ?, NULL, ?)`,
      ).run(id, JSON.stringify(input.content), input.author.kind, input.author.id, input.author.name, input.note, now);
      return requireSummary(id);
    })();
  };

  const addVersion = (
    artifactId: string,
    expectedVersion: number,
    input: ArtifactVersionInput,
  ): { ok: true; artifact: ArtifactSummary; version: ArtifactVersion } | { ok: false; currentVersion: number } => {
    return db.transaction(() => {
      const row = requireRow(artifactId);
      if (row.currentVersion !== expectedVersion) {
        return { ok: false as const, currentVersion: row.currentVersion };
      }
      const next = row.currentVersion + 1;
      const now = Math.max(Date.now(), row.updatedAt + 1);
      db.prepare(
        `INSERT INTO artifact_versions (artifact_id, version, content, author_kind, author_id, author_name, note, restored_from, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        artifactId,
        next,
        JSON.stringify(input.content),
        input.author.kind,
        input.author.id,
        input.author.name,
        input.note,
        input.restoredFrom ?? null,
        now,
      );
      db.prepare("UPDATE artifacts SET current_version = ?, updated_at = ? WHERE id = ?").run(next, now, artifactId);
      return {
        ok: true as const,
        artifact: requireSummary(artifactId),
        version: getVersion(artifactId, next),
      };
    })();
  };

  const rename = (artifactId: string, title: string): ArtifactSummary => {
    return db.transaction(() => {
      const row = requireRow(artifactId);
      const now = Math.max(Date.now(), row.updatedAt + 1);
      db.prepare("UPDATE artifacts SET title = ?, updated_at = ? WHERE id = ?").run(title, now, artifactId);
      return requireSummary(artifactId);
    })();
  };

  const setPinned = (artifactId: string, pinned: boolean): ArtifactSummary => {
    requireRow(artifactId);
    db.prepare("UPDATE artifacts SET pinned = ? WHERE id = ?").run(pinned ? 1 : 0, artifactId);
    return requireSummary(artifactId);
  };

  const setVisibility = (artifactId: string, visibility: ArtifactVisibility): ArtifactSummary => {
    requireRow(artifactId);
    db.prepare("UPDATE artifacts SET visibility = ? WHERE id = ?").run(visibility, artifactId);
    return requireSummary(artifactId);
  };

  const listGrants = (artifactId: string): ArtifactGrant[] =>
    db
      .prepare("SELECT who, role, kind FROM artifact_grants WHERE artifact_id = ? ORDER BY who ASC")
      .all(artifactId) as GrantRow[];

  const share = (
    artifactId: string,
    input: { visibility?: ArtifactVisibility; add?: Array<{ who: string; role: "viewer" | "editor" }>; remove?: string[] },
  ): { artifact: ArtifactSummary; grants: ArtifactGrant[] } => {
    return db.transaction(() => {
      requireRow(artifactId);
      if (input.visibility) db.prepare("UPDATE artifacts SET visibility = ? WHERE id = ?").run(input.visibility, artifactId);
      const now = Date.now();
      for (const entry of input.add ?? []) {
        const kind = entry.who.includes("@") ? "invited" : "member";
        db.prepare(
          `INSERT INTO artifact_grants (artifact_id, who, role, kind, created_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(artifact_id, who) DO UPDATE SET role = excluded.role`,
        ).run(artifactId, entry.who, entry.role, kind, now);
      }
      for (const who of input.remove ?? []) {
        db.prepare("DELETE FROM artifact_grants WHERE artifact_id = ? AND who = ?").run(artifactId, who);
      }
      return { artifact: requireSummary(artifactId), grants: listGrants(artifactId) };
    })();
  };

  const remove = (artifactId: string): void => {
    db.transaction(() => {
      requireRow(artifactId);
      db.prepare("DELETE FROM artifact_comments WHERE artifact_id = ?").run(artifactId);
      db.prepare("DELETE FROM artifact_grants WHERE artifact_id = ?").run(artifactId);
      db.prepare("DELETE FROM artifact_versions WHERE artifact_id = ?").run(artifactId);
      db.prepare("DELETE FROM artifacts WHERE id = ?").run(artifactId);
    })();
  };

  const listComments = (artifactId: string): ArtifactComment[] => {
    requireRow(artifactId);
    return (
      db
        .prepare(`SELECT ${COMMENT_COLUMNS} FROM artifact_comments WHERE artifact_id = ? ORDER BY created_at ASC, rowid ASC`)
        .all(artifactId) as CommentRow[]
    ).map(toComment);
  };

  const addComment = (input: {
    artifactId: string;
    version: number | null;
    parentId: string | null;
    author: ArtifactAuthorInput;
    body: string;
    quote: string | null;
  }): ArtifactComment => {
    return db.transaction(() => {
      requireRow(input.artifactId);
      if (input.parentId) {
        const parent = db
          .prepare("SELECT id FROM artifact_comments WHERE id = ? AND artifact_id = ?")
          .get(input.parentId, input.artifactId);
        if (!parent) throw new Error(`Comment not found: ${input.parentId}`);
      }
      const id = newId("cmt");
      const now = Date.now();
      db.prepare(
        `INSERT INTO artifact_comments (id, artifact_id, version, parent_id, author_kind, author_id, author_name, body, quote, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        id,
        input.artifactId,
        input.version,
        input.parentId,
        input.author.kind,
        input.author.id,
        input.author.name,
        input.body,
        input.quote,
        now,
      );
      const row = db.prepare(`SELECT ${COMMENT_COLUMNS} FROM artifact_comments WHERE id = ?`).get(id) as CommentRow;
      return toComment(row);
    })();
  };

  const getComment = (commentId: string): ArtifactComment | null => {
    const row = db.prepare(`SELECT ${COMMENT_COLUMNS} FROM artifact_comments WHERE id = ?`).get(commentId) as CommentRow | undefined;
    return row ? toComment(row) : null;
  };

  const resolveComment = (commentId: string, resolved: boolean): ArtifactComment => {
    const existing = getComment(commentId);
    if (!existing) throw new Error(`Comment not found: ${commentId}`);
    const now = resolved ? Date.now() : null;
    db.prepare("UPDATE artifact_comments SET resolved_at = ? WHERE id = ?").run(now, commentId);
    return getComment(commentId) as ArtifactComment;
  };

  const removeComment = (commentId: string): void => {
    const existing = getComment(commentId);
    if (!existing) throw new Error(`Comment not found: ${commentId}`);
    db.prepare("DELETE FROM artifact_comments WHERE id = ? OR parent_id = ?").run(commentId, commentId);
  };

  return {
    list,
    getRow,
    getSummary,
    requireSummary,
    requireRow,
    listVersions,
    getVersion,
    create,
    addVersion,
    rename,
    setPinned,
    setVisibility,
    listGrants,
    share,
    remove,
    listComments,
    addComment,
    getComment,
    resolveComment,
    removeComment,
  };
}

export type ArtifactStore = ReturnType<typeof createArtifactStore>;
