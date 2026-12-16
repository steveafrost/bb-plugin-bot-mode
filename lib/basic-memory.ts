import { spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const DEFAULT_BM_PROJECT = "facts";
export const DEFAULT_BM_SKILLS_PROJECT = "skills";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 50;

export interface RunBmOptions {
  input?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export interface RunBmResult {
  stdout: string;
  stderr: string;
  code: number;
}

export class BasicMemoryError extends Error {
  readonly code: number | string | null;
  readonly stderr: string;
  constructor(message: string, options: { code?: number | string | null; stderr?: string } = {}) {
    super(message);
    this.name = "BasicMemoryError";
    this.code = options.code ?? null;
    this.stderr = options.stderr ?? "";
  }
}

function executable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Locate the local `bm` binary. The plugin host PATH may not include ~/.local/bin. */
export function resolveBmBin(): string {
  const configured = process.env.BOT_MODE_BM_BIN?.trim();
  if (configured) return configured;
  const candidates = [
    path.join(homedir(), ".local", "bin", "bm"),
    "/opt/homebrew/bin/bm",
    "/usr/local/bin/bm",
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && executable(candidate)) return candidate;
  }
  return "bm";
}

export function resolveBmProject(): string {
  return process.env.BOT_MODE_BM_PROJECT?.trim() || DEFAULT_BM_PROJECT;
}

export function resolveBmSkillsProject(): string {
  return process.env.BOT_MODE_BM_SKILLS_PROJECT?.trim() || DEFAULT_BM_SKILLS_PROJECT;
}

export function memoryDisabled(): boolean {
  const value = process.env.BOT_MODE_BM_DISABLED?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function parseErrorText(stdout: string, stderr: string, exitCode: number | null, bin: string): string {
  const raw = (stderr || stdout).trim();
  if (!raw) return `${bin} exited with code ${exitCode ?? "unknown"}`;
  // The CLI prints `Error: {"error": "...", "message": "..."}` for validation failures.
  const jsonStart = raw.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as { message?: unknown; error?: unknown };
      if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
      if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
    } catch {
      // fall through to raw text
    }
  }
  return raw.length > 2000 ? `${raw.slice(0, 2000)}…` : raw;
}

/** Run the `bm` CLI with a bounded timeout and captured stdout/stderr. */
export function runBm(
  bin: string,
  args: string[],
  options: RunBmOptions = {},
): Promise<RunBmResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;

    const child = spawn(bin, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (options.signal) options.signal.removeEventListener("abort", onAbort);
      fn();
    };

    const kill = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      kill();
      finish(() => reject(new BasicMemoryError("Basic Memory command was cancelled.")));
    };

    const timer = setTimeout(() => {
      kill();
      finish(() => reject(new BasicMemoryError(`Basic Memory command timed out after ${Math.round(timeoutMs / 1000)}s.`)));
    }, timeoutMs);

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_OUTPUT_BYTES) {
        kill();
        finish(() => reject(new BasicMemoryError("Basic Memory output exceeded the size limit.")));
        return;
      }
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes <= MAX_OUTPUT_BYTES) stderr += chunk.toString("utf8");
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(() => {
        if (error.code === "ENOENT") {
          reject(
            new BasicMemoryError(
              `Basic Memory is not installed or its binary could not be found (${bin}).`,
              { code: "ENOENT" },
            ),
          );
        } else {
          reject(new BasicMemoryError(error.message, { code: error.code ?? null }));
        }
      });
    });
    child.on("close", (code) => {
      finish(() => {
        if (code === 0) {
          resolve({ stdout, stderr, code: 0 });
          return;
        }
        const message = parseErrorText(stdout, stderr, code, bin);
        reject(new BasicMemoryError(message, { code, stderr }));
      });
    });

    child.stdin.on("error", () => {
      // The process may close stdin early; the close handler reports the real outcome.
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

export interface BmProject {
  name: string;
  permalink: string;
  localPath: string;
  isDefault: boolean;
}

export interface BmFoundNote {
  title: string;
  permalink: string;
  filePath: string;
  updatedAt: string;
  fields: Record<string, unknown>;
}

export interface BmSearchResult {
  title: string;
  permalink: string;
  filePath: string;
  content: string;
  updatedAt: string;
}

export interface WriteNoteInput {
  filePath: string;
  title: string;
  content: string;
  noteType: string;
  tags: string[];
  metadata: Record<string, unknown>;
  overwrite?: boolean;
}

export interface WriteNoteResult {
  action: string;
  title: string;
  permalink: string;
  filePath: string;
  checksum: string;
}

export interface BasicMemoryClientOptions {
  bin?: string;
  project?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

/** Thin typed wrapper over the local `bm` CLI. Every call passes --project explicitly. */
export class BasicMemoryClient {
  readonly bin: string;
  readonly project: string;
  private readonly cwd?: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;

  constructor(options: BasicMemoryClientOptions = {}) {
    this.bin = options.bin ?? resolveBmBin();
    this.project = options.project ?? resolveBmProject();
    this.cwd = options.cwd;
    this.env = options.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private run(args: string[], options: { input?: string; timeoutMs?: number; project?: string } = {}): Promise<RunBmResult> {
    const full = [...args];
    if (options.project) full.push("--project", options.project);
    full.push("--json");
    return runBm(this.bin, full, {
      input: options.input,
      timeoutMs: options.timeoutMs ?? this.timeoutMs,
      cwd: this.cwd,
      env: this.env,
    });
  }

  private async runJson<T>(args: string[], options: { input?: string; timeoutMs?: number; project?: string } = {}): Promise<T> {
    const result = await this.run(args, options);
    const text = result.stdout.trim();
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new BasicMemoryError(`Basic Memory returned invalid JSON for "${args.slice(0, 3).join(" ")}".`);
    }
  }

  async version(): Promise<string> {
    const result = await runBm(this.bin, ["--version"], {
      timeoutMs: this.timeoutMs,
      cwd: this.cwd,
      env: this.env,
    });
    return result.stdout.trim() || "unknown";
  }

  async listProjects(): Promise<BmProject[]> {
    const data = await this.runJson<{
      projects?: Array<{ name: string; permalink?: string; local_path?: string; is_default?: boolean }>;
    }>(["project", "list"]);
    return (data.projects ?? []).map((project) => ({
      name: project.name,
      permalink: project.permalink ?? project.name,
      localPath: project.local_path ?? "",
      isDefault: project.is_default === true,
    }));
  }

  async projectTotal(project: string): Promise<number> {
    const data = await this.runJson<{ total_files?: number }>(["status"], { project });
    return typeof data.total_files === "number" ? data.total_files : 0;
  }

  async findNotes(
    folder: string,
    options: {
      filters?: Record<string, unknown>;
      fields?: string[];
      pageSize?: number;
      project?: string;
    } = {},
  ): Promise<BmFoundNote[]> {
    const folderArg = folder.trim();
    if (!folderArg) throw new BasicMemoryError("findNotes requires a folder.");
    const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 100));
    const results: BmFoundNote[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const args = ["tool", "find", folderArg];
      if (options.filters) args.push("--filters", JSON.stringify(options.filters));
      for (const field of options.fields ?? []) args.push("--fields", field);
      args.push("--page-size", String(pageSize), "--page", String(page));
      const data = await this.runJson<{
        results?: Array<Record<string, unknown>>;
        nodes?: Array<Record<string, unknown>>;
        has_more?: boolean;
      }>(args, { project: options.project ?? this.project });
      const rows = data.results ?? data.nodes ?? [];
      for (const row of rows) {
        const filePath = typeof row.file_path === "string" ? row.file_path : "";
        if (!filePath) continue;
        results.push({
          title: typeof row.title === "string" ? row.title : "",
          permalink: typeof row.permalink === "string" ? row.permalink : "",
          filePath,
          updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
          fields:
            row.fields && typeof row.fields === "object"
              ? (row.fields as Record<string, unknown>)
              : {},
        });
      }
      if (!data.has_more || rows.length === 0) break;
    }
    return results;
  }

  async searchNotes(
    query: string,
    options: { path?: string; filters?: Record<string, unknown>; pageSize?: number; project?: string } = {},
  ): Promise<BmSearchResult[]> {
    const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 100));
    const results: BmSearchResult[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const args = ["tool", "search"];
      const trimmed = query.trim();
      if (trimmed) args.push(trimmed);
      if (options.path) args.push("--path", options.path);
      if (options.filters) args.push("--filters", JSON.stringify(options.filters));
      if (trimmed) args.push("--mode", "text");
      args.push("--page-size", String(pageSize), "--page", String(page));
      const data = await this.runJson<{
        results?: Array<Record<string, unknown>>;
        has_more?: boolean;
      }>(args, { project: options.project ?? this.project });
      const rows = data.results ?? [];
      for (const row of rows) {
        const filePath = typeof row.file_path === "string" ? row.file_path : "";
        if (!filePath) continue;
        results.push({
          title: typeof row.title === "string" ? row.title : "",
          permalink: typeof row.permalink === "string" ? row.permalink : "",
          filePath,
          content: typeof row.content === "string" ? row.content : "",
          updatedAt: typeof row.updated_at === "string" ? row.updated_at : "",
        });
      }
      if (!data.has_more || rows.length === 0) break;
    }
    return results;
  }

  async readNote(filePath: string): Promise<{
    title: string;
    permalink: string;
    filePath: string;
    content: string;
    frontmatter: Record<string, unknown>;
    checksum: string;
  }> {
    const data = await this.runJson<{
      title?: string;
      permalink?: string;
      file_path?: string;
      content?: string;
      frontmatter?: Record<string, unknown>;
      checksum?: string;
    }>(["tool", "read", filePath], { project: this.project });
    return {
      title: data.title ?? "",
      permalink: data.permalink ?? "",
      filePath: data.file_path ?? filePath,
      content: data.content ?? "",
      frontmatter: data.frontmatter ?? {},
      checksum: data.checksum ?? "",
    };
  }

  async writeNote(input: WriteNoteInput): Promise<WriteNoteResult> {
    const args = [
      "tool",
      "write",
      "--identifier",
      input.filePath,
      "--title",
      input.title,
      "--note-type",
      input.noteType,
    ];
    for (const tag of input.tags) args.push("--tags", tag);
    if (Object.keys(input.metadata).length > 0) args.push("--metadata", JSON.stringify(input.metadata));
    if (input.overwrite) args.push("--overwrite");
    const data = await this.runJson<{
      action?: string;
      title?: string;
      permalink?: string;
      file_path?: string;
      checksum?: string;
    }>(args, { input: input.content, project: this.project });
    return {
      action: data.action ?? (input.overwrite ? "updated" : "created"),
      title: data.title ?? input.title,
      permalink: data.permalink ?? "",
      filePath: data.file_path ?? input.filePath,
      checksum: data.checksum ?? "",
    };
  }

  async deleteNote(filePath: string): Promise<void> {
    await this.run(["tool", "delete", "--identifier", filePath], { project: this.project });
  }
}
