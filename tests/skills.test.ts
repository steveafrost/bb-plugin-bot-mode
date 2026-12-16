import { describe, expect, it } from "vitest";
import type { BasicMemoryClient, BmFoundNote, BmProject, BmSearchResult, WriteNoteInput, WriteNoteResult } from "../lib/basic-memory";
import { BasicMemorySkillStore, skillSlugFromTitle } from "../lib/skills";
import { agentConfigurationFor, botInstructions } from "../lib/bot-instructions";
import type { Bot } from "../contract";

type FakeNote = {
  filePath: string;
  title: string;
  content: string;
  fields: Record<string, unknown>;
  permalink: string;
  updatedAt: string;
};

class FakeSkillClient {
  bin = "bm";
  project = "skills";
  notes = new Map<string, FakeNote>();
  private clock = Date.parse("2026-12-15T10:00:00.000Z");

  private tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  async version(): Promise<string> {
    return "1.0.0";
  }

  async listProjects(): Promise<BmProject[]> {
    return [{ name: "skills", permalink: "skills", localPath: "/tmp/skills", isDefault: true }];
  }

  async findNotes(folder: string, options: { filters?: Record<string, unknown>; fields?: string[] } = {}): Promise<BmFoundNote[]> {
    const prefix = `${folder.replace(/\/+$/, "")}/`;
    const results: BmFoundNote[] = [];
    for (const note of this.notes.values()) {
      if (!note.filePath.startsWith(prefix)) continue;
      if (options.filters) {
        const matches = Object.entries(options.filters).every(([key, value]) => note.fields[key] === value);
        if (!matches) continue;
      }
      const fields: Record<string, unknown> = {};
      for (const field of options.fields ?? []) {
        if (field in note.fields) fields[field] = note.fields[field];
      }
      results.push({ title: note.title, permalink: note.permalink, filePath: note.filePath, updatedAt: this.tick(), fields });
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
      results.push({ title: note.title, permalink: note.permalink, filePath: note.filePath, content: note.content, updatedAt: note.updatedAt });
    }
    return results;
  }

  async readNote(filePath: string) {
    const note = this.notes.get(filePath);
    if (!note) throw new Error(`note not found: ${filePath}`);
    return { title: note.title, permalink: note.permalink, filePath, content: note.content, frontmatter: note.fields, checksum: "fake" };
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
      permalink: `skills/${input.filePath.replace(/\.md$/, "")}`,
      updatedAt,
    };
    this.notes.set(input.filePath, note);
    return { action: existing ? "updated" : "created", title: input.title, permalink: note.permalink, filePath: input.filePath, checksum: "fake" };
  }

  async deleteNote(filePath: string): Promise<void> {
    if (!this.notes.has(filePath)) throw new Error(`note not found: ${filePath}`);
    this.notes.delete(filePath);
  }
}

function makeStore() {
  const client = new FakeSkillClient();
  let clock = Date.parse("2026-12-15T10:00:00.000Z");
  const store = new BasicMemorySkillStore(client as unknown as BasicMemoryClient, () => new Date((clock += 60_000)));
  return { client, store };
}

function testBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: "bot_test",
    name: "Test Bot",
    role: "Tester",
    instructions: "Test carefully.",
    avatar: null,
    memory: "",
    order: 0,
    pinned: false,
    isChief: false,
    archived: false,
    agentProviderId: null,
    agentModel: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe("skillSlugFromTitle", () => {
  it("derives a valid slug and falls back for short titles", () => {
    expect(skillSlugFromTitle("Weekly Standup Notes!")).toBe("weekly-standup-notes");
    expect(skillSlugFromTitle("X")).toMatch(/^skill-[a-z0-9]{6}$/);
    expect(skillSlugFromTitle("a".repeat(60))).toHaveLength(40);
  });
});

describe("BasicMemorySkillStore", () => {
  it("creates, reads, lists, searches, updates, assigns and deletes skills", async () => {
    const { client, store } = makeStore();
    const created = await store.create({
      title: "Weekly standup",
      summary: "Prepare the weekly update",
      instructions: "Collect shipped work, open risks and next steps.",
      tools: ["linear/list_issues"],
      botIds: ["bot_a"],
    });
    expect(created.slug).toBe("weekly-standup");
    expect(created.filePath).toBe("bot-mode/skills/weekly-standup.md");
    expect(created.origin).toBe("person");
    expect(created.reviewState).toBe("confirmed");
    expect(client.notes.get(created.filePath)?.fields).toMatchObject({
      source: "bot-mode",
      source_kind: "skill",
      slug: "weekly-standup",
      bot_ids: ["bot_a"],
      tools: ["linear/list_issues"],
    });

    await expect(
      store.create({ title: "Duplicate", slug: "weekly-standup", summary: "", tools: [], botIds: [], instructions: "Other." }),
    ).rejects.toThrow('A skill with slug "weekly-standup" already exists.');

    expect((await store.get("weekly-standup"))?.instructions).toContain("open risks");
    expect((await store.list()).map((skill) => skill.slug)).toEqual(["weekly-standup"]);
    expect((await store.list({ query: "risks" })).map((skill) => skill.slug)).toEqual(["weekly-standup"]);
    expect((await store.list({ query: "unrelated" })).length).toBe(0);
    expect((await store.list({ botId: "bot_a" })).length).toBe(1);
    expect((await store.list({ botId: "bot_b" })).length).toBe(0);

    const updated = await store.update({
      slug: "weekly-standup",
      summary: "Updated summary",
      botIds: ["bot_a", "bot_b"],
    });
    expect(updated.summary).toBe("Updated summary");
    expect(updated.botIds).toEqual(["bot_a", "bot_b"]);
    expect(updated.instructions).toContain("open risks");

    await store.remove("weekly-standup");
    expect(await store.get("weekly-standup")).toBeNull();
    await expect(store.remove("weekly-standup")).rejects.toThrow("Skill not found: weekly-standup");
  });

  it("saves proposed bot skills unreviewed and approves them with update", async () => {
    const { store } = makeStore();
    const proposed = await store.create({
      title: "Triage inbox",
      instructions: "Sort by urgency and draft replies.",
      summary: "",
      tools: [],
      botIds: [],
      origin: "bot",
      reviewState: "proposed",
      proposedByBotId: "bot_a",
    });
    expect(proposed.reviewState).toBe("proposed");
    expect(proposed.proposedByBotId).toBe("bot_a");
    expect(proposed.botIds).toEqual([]);

    const approved = await store.update({ slug: proposed.slug, reviewState: "confirmed", botIds: ["bot_a"] });
    expect(approved.reviewState).toBe("confirmed");
    expect(approved.origin).toBe("bot");
    expect(approved.botIds).toEqual(["bot_a"]);
  });

  it("reports unavailable when the skills project is missing", async () => {
    const { client, store } = makeStore();
    client.listProjects = async () => [];
    const status = await store.status();
    expect(status.available).toBe(false);
    expect(status.error).toContain('Basic Memory project "skills" was not found.');
  });
});

describe("bot skill instructions", () => {
  it("injects only assigned skill text into Bot instructions and configuration", () => {
    const bot = testBot();
    const memory = "";
    const skillsText = "### Standup (/standup) — Weekly update\nSummarize shipped work.";
    const instructions = botInstructions(bot, memory, skillsText);
    expect(instructions).toContain("## Skills");
    expect(instructions).toContain("Summarize shipped work.");
    const config = agentConfigurationFor(bot, memory, skillsText);
    expect(config.instructions).toContain("Summarize shipped work.");
    expect(config.tools).toContain("bot_mode_read_skill");
  });
});
