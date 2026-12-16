import { describe, expect, it } from "vitest";
import type { BasicMemoryClient, BmFoundNote, BmProject, BmSearchResult, WriteNoteInput, WriteNoteResult } from "../lib/basic-memory";
import { BasicMemoryStore, parseImportedMemories } from "../lib/memory";

type FakeNote = {
  filePath: string;
  title: string;
  content: string;
  fields: Record<string, unknown>;
  permalink: string;
  updatedAt: string;
};

/** Small in-memory stand-in for the bm CLI: folder prefix, frontmatter filters, search. */
class FakeBmClient {
  bin = "bm";
  project = "facts";
  notes = new Map<string, FakeNote>();
  failProjectTotal: string | null = null;
  private clock = Date.parse("2026-12-15T10:00:00.000Z");

  tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  async version(): Promise<string> {
    return "1.0.0";
  }

  async listProjects(): Promise<BmProject[]> {
    return [
      { name: "facts", permalink: "facts", localPath: "/tmp/facts", isDefault: true },
      { name: "skills", permalink: "skills", localPath: "/tmp/skills", isDefault: false },
    ];
  }

  async projectTotal(project: string): Promise<number> {
    if (project === this.failProjectTotal) throw new Error("project unreadable");
    return 7;
  }

  async findNotes(folder: string, options: { filters?: Record<string, unknown>; fields?: string[] } = {}): Promise<BmFoundNote[]> {
    const prefix = `${folder.replace(/\/+$/, "")}/`;
    const results: BmFoundNote[] = [];
    for (const note of this.notes.values()) {
      if (!note.filePath.startsWith(prefix)) continue;
      if (options.filters) {
        const ok = Object.entries(options.filters).every(([key, value]) => note.fields[key] === value);
        if (!ok) continue;
      }
      const fields: Record<string, unknown> = {};
      for (const field of options.fields ?? []) {
        if (field in note.fields) fields[field] = note.fields[field];
      }
      results.push({
        title: note.title,
        permalink: note.permalink,
        filePath: note.filePath,
        updatedAt: this.tick(),
        fields,
      });
    }
    return results;
  }

  async searchNotes(query: string, options: { path?: string } = {}): Promise<BmSearchResult[]> {
    const prefix = options.path ? `${options.path.replace(/\/+$/, "")}/` : "";
    const needle = query.trim().toLowerCase();
    const results: BmSearchResult[] = [];
    for (const note of this.notes.values()) {
      if (prefix && !note.filePath.startsWith(prefix)) continue;
      if (needle && !`${note.title}\n${note.content}`.toLowerCase().includes(needle)) continue;
      results.push({
        title: note.title,
        permalink: note.permalink,
        filePath: note.filePath,
        content: note.content,
        updatedAt: note.updatedAt,
      });
    }
    return results;
  }

  async readNote(filePath: string) {
    const note = this.notes.get(filePath);
    if (!note) throw new Error(`note not found: ${filePath}`);
    return {
      title: note.title,
      permalink: note.permalink,
      filePath,
      content: note.content,
      frontmatter: note.fields,
      checksum: "fake",
    };
  }

  async writeNote(input: WriteNoteInput): Promise<WriteNoteResult> {
    const existing = this.notes.get(input.filePath);
    if (existing && !input.overwrite) throw new Error(`note exists: ${input.filePath}`);
    const updatedAt = this.tick();
    const note: FakeNote = {
      filePath: input.filePath,
      title: input.title,
      content: input.content,
      fields: { ...input.metadata, updated_at: updatedAt },
      permalink: `facts/${input.filePath.replace(/\.md$/, "")}`,
      updatedAt,
    };
    this.notes.set(input.filePath, note);
    return {
      action: existing ? "updated" : "created",
      title: input.title,
      permalink: note.permalink,
      filePath: input.filePath,
      checksum: "fake",
    };
  }

  async deleteNote(filePath: string): Promise<{ action: string; filePath: string }> {
    if (!this.notes.has(filePath)) throw new Error(`note not found: ${filePath}`);
    this.notes.delete(filePath);
    return { action: "deleted", filePath };
  }
}

function makeStore() {
  const client = new FakeBmClient();
  let clock = Date.parse("2026-12-15T10:00:00.000Z");
  const store = new BasicMemoryStore(client as unknown as BasicMemoryClient, () => new Date((clock += 60_000)));
  return { client, store };
}

describe("parseImportedMemories", () => {
  it("splits lines, strips bullets and numbering, skips blanks, duplicates, and oversized facts", () => {
    const long = "x".repeat(6001);
    const parsed = parseImportedMemories(
      ["- Prefers morning meetings", "1. Works on Kindle digest", "", "• Prefers morning meetings", long, "  Uses Rust  ".trim()].join("\n"),
    );
    expect(parsed.lines).toEqual(["Prefers morning meetings", "Works on Kindle digest", "Uses Rust"]);
    expect(parsed.skipped).toBe(2);
  });
});

describe("BasicMemoryStore", () => {
  it("creates a shared person fact with frontmatter provenance and reads it back", async () => {
    const { client, store } = makeStore();
    const item = await store.create({ content: "Prefers short meetings.", scope: "shared", botId: null });
    expect(item.filePath.startsWith("bot-mode/shared/")).toBe(true);
    expect(item.formedBy).toBe("person");
    expect(item.reviewState).toBe("confirmed");
    expect(item.enabled).toBe(true);
    expect(item.permalink).toContain(item.filePath.replace(/\.md$/, ""));

    const note = client.notes.get(item.filePath)!;
    expect(note.fields).toMatchObject({
      source: "bot-mode",
      memory_id: item.id,
      scope: "shared",
      formed_by: "person",
      review_state: "confirmed",
      enabled: true,
    });
    expect(note.fields.bot_id).toBeUndefined();
    expect(note.content).toBe("Prefers short meetings.");

    const all = await store.all();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: item.id, content: "Prefers short meetings.", scope: "shared" });
  });

  it("requires a bot for bot-scoped memories and keeps bot memories separate", async () => {
    const { store } = makeStore();
    await expect(store.create({ content: "Knows Rust", scope: "bot", botId: null })).rejects.toThrow("A Bot is required");
    const botMemory = await store.create({
      content: "Noticed a preference for terse replies.",
      scope: "bot",
      botId: "bot_1",
      formedBy: "bot",
      reviewState: "unreviewed",
    });
    expect(botMemory.filePath.startsWith("bot-mode/bots/bot_1/")).toBe(true);
    expect(botMemory).toMatchObject({ formedBy: "bot", reviewState: "unreviewed", scope: "bot", botId: "bot_1" });

    const filtered = await store.list({ scope: "bot", botId: "bot_1", reviewState: "unreviewed", page: 1, pageSize: 50 });
    expect(filtered.items.map((item) => item.id)).toEqual([botMemory.id]);
    expect(filtered.total).toBe(1);
  });

  it("updates content, enabled, and review state without losing provenance", async () => {
    const { store } = makeStore();
    const item = await store.create({
      content: "Likes tea",
      scope: "bot",
      botId: "bot_1",
      formedBy: "bot",
      reviewState: "unreviewed",
    });
    const confirmed = await store.update({ id: item.id, reviewState: "confirmed", enabled: false });
    expect(confirmed).toMatchObject({ reviewState: "confirmed", enabled: false, formedBy: "bot", botId: "bot_1" });
    const edited = await store.update({ id: item.id, content: "Likes green tea" });
    expect(edited).toMatchObject({ content: "Likes green tea", edited: true, enabled: false, reviewState: "confirmed" });
    expect((await store.all())[0]).toMatchObject({ content: "Likes green tea", enabled: false, reviewState: "confirmed" });
  });

  it("searches content and paginates lists", async () => {
    const { store } = makeStore();
    await store.create({ content: "Prefers morning meetings", scope: "shared", botId: null });
    await store.create({ content: "Working on the Kindle news digest", scope: "shared", botId: null });
    await store.create({ content: "No meetings before noon", scope: "shared", botId: null });

    const search = await store.search("meetings");
    expect(search.map((item) => item.content).sort()).toEqual(["No meetings before noon", "Prefers morning meetings"]);

    const firstPage = await store.list({ page: 1, pageSize: 2 });
    expect(firstPage.items).toHaveLength(2);
    expect(firstPage.total).toBe(3);
    expect(firstPage.hasMore).toBe(true);
    const secondPage = await store.list({ page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.hasMore).toBe(false);

    const queried = await store.list({ query: "morning", page: 1, pageSize: 50 });
    expect(queried.items.map((item) => item.content)).toEqual(["Prefers morning meetings"]);
  });

  it("imports pasted lines as confirmed import memories and deletes notes", async () => {
    const { store } = makeStore();
    const result = await store.importMemories({
      text: "- Prefers dark mode\n- Prefers dark mode\n- Uses a Mac\n" + "z".repeat(6001),
      sourceApp: "Claude",
      botId: null,
    });
    expect(result.imported).toHaveLength(2);
    expect(result.skipped).toBe(2);
    expect(result.imported[0]).toMatchObject({
      content: "Prefers dark mode",
      formedBy: "import",
      reviewState: "confirmed",
      sourceApp: "Claude",
      provenance: "Imported from Claude",
    });
    const removed = await store.remove(result.imported[0]!.id);
    expect(removed).toEqual({ ok: true, id: result.imported[0]!.id });
    expect((await store.all()).map((item) => item.content)).toEqual(["Uses a Mac"]);
  });

  it("manages per-Bot sources: add, duplicate, sync, failure state, pause, remove", async () => {
    const { client, store } = makeStore();
    await expect(store.addSource({ botId: "bot_1", project: "missing" })).rejects.toThrow("Basic Memory project not found");

    const source = await store.addSource({ botId: "bot_1", project: "skills", title: "Skills vault" });
    expect(source).toMatchObject({
      title: "Skills vault",
      project: "skills",
      botId: "bot_1",
      enabled: true,
      syncStatus: "idle",
      imported: 0,
    });
    const duplicate = await store.addSource({ botId: "bot_1", project: "skills" });
    expect(duplicate.id).toBe(source.id);

    const synced = await store.syncSource(source.id);
    expect(synced).toMatchObject({ syncStatus: "succeeded", imported: 7 });
    expect(synced.lastSyncAt).toBeTruthy();

    client.failProjectTotal = "skills";
    await expect(store.syncSource(source.id)).rejects.toThrow("project unreadable");
    const afterFailure = (await store.listSources("bot_1"))[0]!;
    expect(afterFailure.syncStatus).toBe("error");
    expect(afterFailure.imported).toBe(7);
    expect(afterFailure.lastSyncAt).toBe(synced.lastSyncAt);

    const paused = await store.setSourceEnabled(source.id, false);
    expect(paused.enabled).toBe(false);
    expect((await store.listSources("bot_1"))[0]!.enabled).toBe(false);
    expect(await store.listSources("bot_2")).toEqual([]);

    await store.removeSource(source.id);
    expect(await store.listSources("bot_1")).toEqual([]);
  });

  it("reports Basic Memory availability and the configured project", async () => {
    const { client, store } = makeStore();
    expect(await store.status()).toEqual({
      available: true,
      bin: "bm",
      project: "facts",
      version: "1.0.0",
      error: null,
    });
    client.project = "nope";
    const missing = await store.status();
    expect(missing.available).toBe(false);
    expect(missing.error).toContain('project "nope" was not found');
  });
});
