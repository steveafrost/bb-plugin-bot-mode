import type {
  Artifact,
  ArtifactAuthor,
  ArtifactDetail,
  ArtifactKind,
  ArtifactListInput,
  ArtifactShareInput,
  ArtifactSummary,
  ArtifactVersion,
  ArtifactWriteOutput,
} from "../contract";
import type { ArtifactAuthorInput, ArtifactSourceInput, ArtifactStore } from "./artifact-store";
import {
  exportArtifactFile,
  renderArtifactHtml,
  supportedArtifactExports,
  type ExportedArtifactFile,
} from "./artifact-render";

type JsonRecord = Record<string, unknown>;
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const MAX_CONTENT_BYTES = 8 * 1024 * 1024;
const SLIDE_LAYOUTS = new Set([
  "title",
  "section",
  "title-body",
  "two-column",
  "image",
  "chart",
  "table",
  "quote",
  "big-number",
  "blank",
]);
const WIDGET_TYPES = new Set(["metric", "bar", "line", "area", "pie", "table", "text", "progress"]);

export const PERSON_AUTHOR: ArtifactAuthor = { kind: "person", id: null, name: "You" };

export class ArtifactConflictError extends Error {
  readonly currentVersion: number;
  constructor(currentVersion: number) {
    super(`Artifact has moved on to version ${currentVersion}. Read it and try again.`);
    this.name = "ArtifactConflictError";
    this.currentVersion = currentVersion;
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireString(record: JsonRecord, key: string, kind: string): string {
  const value = record[key];
  if (typeof value !== "string") throw new Error(`${kind} content needs a string "${key}".`);
  return value;
}

function requireArray(record: JsonRecord, key: string, kind: string): unknown[] {
  const value = record[key];
  if (!Array.isArray(value)) throw new Error(`${kind} content needs an array "${key}".`);
  return value;
}

function requireRecord(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`${label} must be an object.`);
  return value;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Validate an artifact's content against its kind and normalize it to plain
 * JSON. Throws a readable error the person or Bot can act on.
 */
export function validateArtifactContent(kind: ArtifactKind, content: unknown): JsonRecord {
  if (!isRecord(content)) throw new Error(`Artifact content for a ${kind} must be a JSON object.`);
  let normalized: JsonRecord;
  try {
    const serialized = JSON.stringify(content);
    if (serialized === undefined) throw new Error("not serializable");
    if (Buffer.byteLength(serialized, "utf8") > MAX_CONTENT_BYTES) {
      throw new Error("Artifact content must be at most 8 MiB as JSON.");
    }
    normalized = JSON.parse(serialized) as JsonRecord;
  } catch (error) {
    if (error instanceof Error && /at most 8 MiB/.test(error.message)) throw error;
    throw new Error("Artifact content must be serializable JSON.");
  }
  switch (kind) {
    case "document":
      requireString(normalized, "markdown", "document");
      break;
    case "slides": {
      const slides = requireArray(normalized, "slides", "slides");
      slides.forEach((slide, index) => {
        const record = requireRecord(slide, `Slide ${index + 1}`);
        const layout = requireString(record, "layout", `Slide ${index + 1}`);
        if (!SLIDE_LAYOUTS.has(layout)) {
          throw new Error(`Slide ${index + 1} has unknown layout "${layout}".`);
        }
        const blocks = requireArray(record, "blocks", `Slide ${index + 1}`);
        blocks.forEach((block, blockIndex) => {
          const b = requireRecord(block, `Slide ${index + 1} block ${blockIndex + 1}`);
          requireString(b, "type", `Slide ${index + 1} block ${blockIndex + 1}`);
        });
        if (record.notes !== undefined && typeof record.notes !== "string") {
          throw new Error(`Slide ${index + 1} notes must be a string.`);
        }
      });
      if (normalized.theme !== undefined) requireRecord(normalized.theme, "Slides theme");
      break;
    }
    case "dashboard": {
      const datasets = requireRecord(normalized.datasets, "Dashboard datasets");
      for (const [name, value] of Object.entries(datasets)) {
        const dataset = requireRecord(value, `Dataset "${name}"`);
        requireArray(dataset, "columns", `Dataset "${name}"`);
        requireArray(dataset, "rows", `Dataset "${name}"`);
      }
      const widgets = requireArray(normalized, "widgets", "dashboard");
      widgets.forEach((widget, index) => {
        const record = requireRecord(widget, `Widget ${index + 1}`);
        const type = requireString(record, "type", `Widget ${index + 1}`);
        if (!WIDGET_TYPES.has(type)) throw new Error(`Widget ${index + 1} has unknown type "${type}".`);
        requireString(record, "id", `Widget ${index + 1}`);
      });
      if (normalized.theme !== undefined) requireRecord(normalized.theme, "Dashboard theme");
      break;
    }
    case "sheet": {
      const sheets = requireArray(normalized, "sheets", "sheet");
      if (sheets.length === 0) throw new Error("Sheet content needs at least one sheet.");
      sheets.forEach((sheet, index) => {
        const record = requireRecord(sheet, `Sheet ${index + 1}`);
        requireString(record, "name", `Sheet ${index + 1}`);
        requireArray(record, "columns", `Sheet ${index + 1}`);
        const rows = requireArray(record, "rows", `Sheet ${index + 1}`);
        rows.forEach((row, rowIndex) => {
          if (!Array.isArray(row) && !isRecord(row)) {
            throw new Error(`Sheet ${index + 1} row ${rowIndex + 1} must be an array or object.`);
          }
        });
      });
      break;
    }
    case "diagram": {
      const format = requireString(normalized, "format", "diagram");
      if (format !== "mermaid" && format !== "svg") {
        throw new Error('Diagram content format must be "mermaid" or "svg".');
      }
      requireString(normalized, "source", "diagram");
      break;
    }
    case "page": {
      const files = requireRecord(normalized.files, "Page files");
      for (const [path, source] of Object.entries(files)) {
        if (typeof source !== "string") throw new Error(`Page file "${path}" must be a string.`);
      }
      const entry = requireString(normalized, "entry", "page");
      if (!(entry in files)) throw new Error(`Page entry "${entry}" is not one of its files.`);
      if (normalized.packages !== undefined) {
        const packages = requireRecord(normalized.packages, "Page packages");
        for (const [name, version] of Object.entries(packages)) {
          if (typeof version !== "string") throw new Error(`Page package "${name}" must be an exact version string.`);
        }
      }
      break;
    }
  }
  return normalized;
}

function requireArtifact(store: ArtifactStore, artifactId: string): ArtifactSummary {
  return store.requireSummary(artifactId);
}

function writeResult(summary: ArtifactSummary, version: ArtifactVersion): ArtifactWriteOutput {
  return { artifact: summary, version };
}

function editText(
  kind: ArtifactKind,
  content: JsonRecord,
  file: string | undefined,
): { text: string; rebuild: (text: string) => JsonRecord; describe: string } {
  if (kind === "document") {
    if (file) throw new Error('"file" is only for page artifacts.');
    return {
      text: typeof content.markdown === "string" ? content.markdown : "",
      rebuild: (text) => ({ ...content, markdown: text }),
      describe: "document Markdown",
    };
  }
  if (kind === "diagram") {
    if (file) throw new Error('"file" is only for page artifacts.');
    return {
      text: typeof content.source === "string" ? content.source : "",
      rebuild: (text) => ({ ...content, source: text }),
      describe: "diagram source",
    };
  }
  if (kind === "page") {
    const files = isRecord(content.files) ? content.files : {};
    const entry = typeof content.entry === "string" ? content.entry : "";
    const target = file ?? entry;
    if (!target || typeof files[target] !== "string") {
      throw new Error(`Page file not found: ${target || "(entry)"}`);
    }
    return {
      text: files[target] as string,
      rebuild: (text) => ({ ...content, files: { ...files, [target]: text } }),
      describe: `page file "${target}"`,
    };
  }
  if (file) throw new Error('"file" is only for page artifacts.');
  return {
    text: JSON.stringify(content, null, 2),
    rebuild: (text) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        throw new Error(`Edited content is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
      }
      return validateArtifactContent(kind, parsed);
    },
    describe: `${kind} content JSON`,
  };
}

function applyEdits(text: string, edits: Array<{ old: string; new: string }>, describe: string): string {
  let current = text;
  edits.forEach((edit, index) => {
    const parts = current.split(edit.old);
    const count = parts.length - 1;
    if (count === 0) {
      throw new Error(`Edit ${index + 1} matched nothing in the ${describe}. Nothing was changed.`);
    }
    if (count > 1) {
      throw new Error(`Edit ${index + 1} matched ${count} times in the ${describe}; it must match exactly once. Nothing was changed.`);
    }
    current = parts[0] + edit.new + parts[1];
  });
  return current;
}

function parsePointer(pointer: string, operation: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new Error(`${operation}: JSON Pointer must start with "/" or be empty.`);
  return pointer
    .slice(1)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

function arrayIndex(token: string, length: number, operation: string, allowEnd: boolean): number {
  if (token === "-" && allowEnd) return length;
  if (!/^(0|[1-9][0-9]*)$/.test(token)) {
    throw new Error(`${operation}: "${token}" is not an array index.`);
  }
  const index = Number(token);
  if (index > length || (!allowEnd && index === length)) {
    throw new Error(`${operation}: array index ${index} is out of range.`);
  }
  return index;
}

function getPointerValue(doc: JsonValue, tokens: string[], operation: string): JsonValue {
  let current: JsonValue = doc;
  for (const token of tokens) {
    if (Array.isArray(current)) {
      current = current[arrayIndex(token, current.length, operation, false)];
    } else if (isRecord(current)) {
      if (!Object.prototype.hasOwnProperty.call(current, token)) {
        throw new Error(`${operation}: path token "${token}" was not found.`);
      }
      current = current[token];
    } else {
      throw new Error(`${operation}: cannot descend into a non-container at "${token}".`);
    }
  }
  return current;
}

function parentAt(doc: JsonValue, tokens: string[], operation: string): { parent: JsonValue; token: string } {
  if (tokens.length === 0) throw new Error(`${operation}: the document root has no parent.`);
  const parent = getPointerValue(doc, tokens.slice(0, -1), operation);
  return { parent, token: tokens[tokens.length - 1] };
}

function addAt(doc: JsonValue, tokens: string[], value: JsonValue, operation: string): JsonValue {
  if (tokens.length === 0) return cloneJson(value);
  const { parent, token } = parentAt(doc, tokens, operation);
  if (Array.isArray(parent)) {
    const index = arrayIndex(token, parent.length, operation, true);
    parent.splice(index, 0, cloneJson(value));
    return doc;
  }
  if (isRecord(parent)) {
    parent[token] = cloneJson(value);
    return doc;
  }
  throw new Error(`${operation}: parent is not an object or array.`);
}

function removeAt(doc: JsonValue, tokens: string[], operation: string): { doc: JsonValue; removed: JsonValue } {
  if (tokens.length === 0) throw new Error(`${operation}: cannot remove the document root.`);
  const { parent, token } = parentAt(doc, tokens, operation);
  if (Array.isArray(parent)) {
    const index = arrayIndex(token, parent.length, operation, false);
    const [removed] = parent.splice(index, 1);
    return { doc, removed };
  }
  if (isRecord(parent)) {
    if (!Object.prototype.hasOwnProperty.call(parent, token)) {
      throw new Error(`${operation}: path token "${token}" was not found.`);
    }
    const removed = parent[token];
    delete parent[token];
    return { doc, removed };
  }
  throw new Error(`${operation}: parent is not an object or array.`);
}

function replaceAt(doc: JsonValue, tokens: string[], value: JsonValue, operation: string): JsonValue {
  if (tokens.length === 0) return cloneJson(value);
  const { parent, token } = parentAt(doc, tokens, operation);
  if (Array.isArray(parent)) {
    const index = arrayIndex(token, parent.length, operation, false);
    parent[index] = cloneJson(value);
    return doc;
  }
  if (isRecord(parent)) {
    if (!Object.prototype.hasOwnProperty.call(parent, token)) {
      throw new Error(`${operation}: path token "${token}" was not found.`);
    }
    parent[token] = cloneJson(value);
    return doc;
  }
  throw new Error(`${operation}: parent is not an object or array.`);
}

export function applyJsonPatch(
  input: JsonRecord,
  operations: Array<{ op: "add" | "remove" | "replace" | "move" | "copy" | "test"; path: string; from?: string; value?: unknown }>,
): JsonRecord {
  let doc: JsonValue = cloneJson(input) as JsonValue;
  operations.forEach((operation, index) => {
    const label = `Patch operation ${index + 1} (${operation.op})`;
    const tokens = parsePointer(operation.path, label);
    const hasValue = Object.prototype.hasOwnProperty.call(operation, "value");
    switch (operation.op) {
      case "add":
        if (!hasValue) throw new Error(`${label} needs a value.`);
        doc = addAt(doc, tokens, cloneJson(operation.value) as JsonValue, label);
        break;
      case "remove":
        doc = removeAt(doc, tokens, label).doc;
        break;
      case "replace":
        if (!hasValue) throw new Error(`${label} needs a value.`);
        doc = replaceAt(doc, tokens, cloneJson(operation.value) as JsonValue, label);
        break;
      case "move": {
        if (!operation.from) throw new Error(`${label} needs "from".`);
        const fromTokens = parsePointer(operation.from, label);
        if (fromTokens.length < tokens.length && fromTokens.every((token, i) => tokens[i] === token)) {
          throw new Error(`${label}: cannot move a value into one of its own children.`);
        }
        const removed = removeAt(doc, fromTokens, label);
        doc = addAt(removed.doc, tokens, removed.removed, label);
        break;
      }
      case "copy": {
        if (!operation.from) throw new Error(`${label} needs "from".`);
        const fromTokens = parsePointer(operation.from, label);
        const value = getPointerValue(doc, fromTokens, label);
        doc = addAt(doc, tokens, value, label);
        break;
      }
      case "test": {
        if (!hasValue) throw new Error(`${label} needs a value.`);
        const actual = getPointerValue(doc, tokens, label);
        if (!deepEqual(actual, operation.value)) {
          throw new Error(`${label} failed: the value at ${operation.path || "/"} is not equal to the test value.`);
        }
        break;
      }
    }
  });
  if (!isRecord(doc)) throw new Error("Patch result must be a JSON object.");
  return doc;
}

function authorInput(author: ArtifactAuthor): ArtifactAuthorInput {
  return { kind: author.kind, id: author.id, name: author.name };
}

export function createArtifactService(store: ArtifactStore) {
  const detailOf = (artifactId: string, version?: number): ArtifactDetail => {
    const artifact = store.requireSummary(artifactId);
    const selected = store.getVersion(artifactId, version);
    return {
      artifact,
      version: selected,
      versions: store.listVersions(artifactId),
      comments: store.listComments(artifactId),
      grants: store.listGrants(artifactId),
    };
  };

  const list = (input: ArtifactListInput) => store.list(input);

  const get = (input: { artifactId: string; version?: number }): ArtifactDetail => detailOf(input.artifactId, input.version);

  const create = (
    input: { title: string; kind: ArtifactKind; content: JsonRecord; note?: string },
    author: ArtifactAuthor = PERSON_AUTHOR,
    source: ArtifactSourceInput = { threadId: null, botId: null },
  ): ArtifactWriteOutput => {
    const content = validateArtifactContent(input.kind, input.content);
    const summary = store.create({
      title: input.title,
      kind: input.kind,
      content,
      author: authorInput(author),
      source,
      note: input.note || null,
    });
    return writeResult(summary, store.getVersion(summary.id, 1));
  };

  const rewrite = (
    input: { artifactId: string; ifVersion: number; content: JsonRecord; note?: string },
    author: ArtifactAuthor = PERSON_AUTHOR,
  ): ArtifactWriteOutput => {
    const summary = requireArtifact(store, input.artifactId);
    const content = validateArtifactContent(summary.kind, input.content);
    const result = store.addVersion(input.artifactId, input.ifVersion, {
      content,
      author: authorInput(author),
      note: input.note || null,
    });
    if (!result.ok) throw new ArtifactConflictError(result.currentVersion);
    return writeResult(result.artifact, result.version);
  };

  const edit = (
    input: { artifactId: string; ifVersion: number; edits: Array<{ old: string; new: string }>; file?: string; note?: string },
    author: ArtifactAuthor = PERSON_AUTHOR,
  ): ArtifactWriteOutput => {
    const summary = requireArtifact(store, input.artifactId);
    const current = store.getVersion(input.artifactId);
    if (current.version !== input.ifVersion) throw new ArtifactConflictError(current.version);
    const target = editText(summary.kind, current.content, input.file);
    const edited = applyEdits(target.text, input.edits, target.describe);
    const content = validateArtifactContent(summary.kind, target.rebuild(edited));
    const result = store.addVersion(input.artifactId, input.ifVersion, {
      content,
      author: authorInput(author),
      note: input.note || null,
    });
    if (!result.ok) throw new ArtifactConflictError(result.currentVersion);
    return writeResult(result.artifact, result.version);
  };

  const patch = (
    input: {
      artifactId: string;
      ifVersion: number;
      operations: Array<{ op: "add" | "remove" | "replace" | "move" | "copy" | "test"; path: string; from?: string; value?: unknown }>;
      note?: string;
    },
    author: ArtifactAuthor = PERSON_AUTHOR,
  ): ArtifactWriteOutput => {
    const summary = requireArtifact(store, input.artifactId);
    const current = store.getVersion(input.artifactId);
    if (current.version !== input.ifVersion) throw new ArtifactConflictError(current.version);
    const patched = applyJsonPatch(current.content, input.operations);
    const content = validateArtifactContent(summary.kind, patched);
    const result = store.addVersion(input.artifactId, input.ifVersion, {
      content,
      author: authorInput(author),
      note: input.note || null,
    });
    if (!result.ok) throw new ArtifactConflictError(result.currentVersion);
    return writeResult(result.artifact, result.version);
  };

  const rename = (input: { artifactId: string; title: string }): ArtifactSummary =>
    store.rename(input.artifactId, input.title);

  const restore = (
    input: { artifactId: string; version: number; ifVersion: number; note?: string },
    author: ArtifactAuthor = PERSON_AUTHOR,
  ): ArtifactWriteOutput => {
    const summary = requireArtifact(store, input.artifactId);
    const old = store.getVersion(input.artifactId, input.version);
    const result = store.addVersion(input.artifactId, input.ifVersion, {
      content: validateArtifactContent(summary.kind, old.content),
      author: authorInput(author),
      note: input.note || `Restored from version ${input.version}`,
      restoredFrom: input.version,
    });
    if (!result.ok) throw new ArtifactConflictError(result.currentVersion);
    return writeResult(result.artifact, result.version);
  };

  const pin = (input: { artifactId: string; pinned: boolean }): ArtifactSummary =>
    store.setPinned(input.artifactId, input.pinned);

  const share = (input: ArtifactShareInput) =>
    store.share(input.artifactId, {
      visibility: input.visibility,
      add: input.add,
      remove: input.remove,
    });

  const remove = (artifactId: string) => {
    store.remove(artifactId);
    return { ok: true as const, artifactId };
  };

  const duplicate = (
    input: { artifactId: string; title?: string; version?: number },
    author: ArtifactAuthor = PERSON_AUTHOR,
  ): ArtifactSummary => {
    const source = requireArtifact(store, input.artifactId);
    const version = store.getVersion(input.artifactId, input.version);
    const title = input.title ?? `${source.title} (copy)`;
    return store.create({
      title: title.slice(0, 200),
      kind: source.kind,
      content: validateArtifactContent(source.kind, version.content),
      author: authorInput(author),
      source: { threadId: null, botId: null },
      note: `Copied from version ${version.version}`,
    });
  };

  const exportInfo = (input: { artifactId: string; format: string; version?: number }) => {
    const summary = requireArtifact(store, input.artifactId);
    const version = store.getVersion(input.artifactId, input.version);
    const file = exportArtifactFile(summary.kind, summary.title, version.content, input.format);
    return {
      artifactId: summary.id,
      version: version.version,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: Buffer.byteLength(file.body, "utf8"),
      url: `/api/v1/plugins/bot-mode/http/artifacts/export?id=${encodeURIComponent(summary.id)}&format=${encodeURIComponent(input.format)}&version=${version.version}`,
    };
  };

  const exportFile = (input: { artifactId: string; format: string; version?: number }): ExportedArtifactFile => {
    const summary = requireArtifact(store, input.artifactId);
    const version = store.getVersion(input.artifactId, input.version);
    return exportArtifactFile(summary.kind, summary.title, version.content, input.format);
  };

  const previewHtml = (artifactId: string, version?: number): string => {
    const artifact = store.requireSummary(artifactId);
    const selected = store.getVersion(artifactId, version);
    return renderArtifactHtml(artifact.kind, artifact.title, selected.content);
  };

  const publicViewHtml = (artifactId: string): { html: string; title: string; kind: ArtifactKind } | null => {
    const summary = store.getSummary(artifactId);
    if (!summary || summary.visibility !== "public") return null;
    const selected = store.getVersion(artifactId);
    return {
      html: renderArtifactHtml(summary.kind, summary.title, selected.content),
      title: summary.title,
      kind: summary.kind,
    };
  };

  const comments = {
    list: (artifactId: string) => store.listComments(artifactId),
    add: (
      input: { artifactId: string; body: string; version?: number; parentId?: string; quote?: string },
      author: ArtifactAuthor = PERSON_AUTHOR,
    ) => {
      const summary = requireArtifact(store, input.artifactId);
      const version = input.version ?? summary.currentVersion;
      store.getVersion(input.artifactId, version);
      return store.addComment({
        artifactId: input.artifactId,
        version,
        parentId: input.parentId ?? null,
        author: authorInput(author),
        body: input.body,
        quote: input.quote ?? null,
      });
    },
    resolve: (commentId: string, resolved: boolean) => store.resolveComment(commentId, resolved),
    remove: (commentId: string) => {
      store.removeComment(commentId);
      return { ok: true as const, commentId };
    },
  };

  const availableActions = (kind: ArtifactKind) => supportedArtifactExports(kind);

  return {
    store,
    list,
    get,
    create,
    rewrite,
    edit,
    patch,
    rename,
    restore,
    pin,
    share,
    remove,
    duplicate,
    exportInfo,
    exportFile,
    previewHtml,
    publicViewHtml,
    comments,
    availableActions,
  };
}

export type ArtifactService = ReturnType<typeof createArtifactService>;
export type { Artifact, ArtifactDetail };
