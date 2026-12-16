import {
  BasicMemoryClient,
  BasicMemoryError,
  memoryDisabled,
  resolveBmBin,
  resolveBmSkillsProject,
  type BmFoundNote,
} from "./basic-memory";
import type {
  SkillCreateInput,
  SkillItem,
  SkillListInput,
  SkillOrigin,
  SkillReviewState,
  SkillStatus,
  SkillUpdateInput,
} from "../contract";

export const SKILLS_ROOT = "bot-mode/skills";
export const SKILL_INSTRUCTIONS_MAX_CHARS = 20_000;
const SKILL_FIELDS = [
  "slug",
  "title",
  "summary",
  "tools",
  "bot_ids",
  "origin",
  "review_state",
  "imported_from",
  "proposed_by_bot_id",
  "created_at",
  "updated_at",
];

export interface SkillCreateRecord extends SkillCreateInput {
  origin?: SkillOrigin;
  reviewState?: SkillReviewState;
  importedFrom?: string | null;
  proposedByBotId?: string | null;
}

export interface SkillStore {
  status(): Promise<SkillStatus>;
  all(): Promise<SkillItem[]>;
  search(query: string): Promise<SkillItem[]>;
  list(input?: SkillListInput): Promise<SkillItem[]>;
  get(slug: string): Promise<SkillItem | null>;
  create(input: SkillCreateRecord): Promise<SkillItem>;
  update(input: SkillUpdateInput): Promise<SkillItem>;
  remove(slug: string): Promise<void>;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function skillSlugFromTitle(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  if (slug.length >= 2) return slug;
  return `skill-${Math.random().toString(36).slice(2, 8)}`;
}

function validateSlug(slug: string): string {
  const trimmed = slug.trim();
  if (!/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(trimmed)) {
    throw new BasicMemoryError(
      "Skill slug must be 2-40 lowercase letters, digits or hyphens and start and end with a letter or digit.",
    );
  }
  return trimmed;
}

function skillFilePath(slug: string): string {
  return `${SKILLS_ROOT}/${slug}.md`;
}

function isSkillPath(filePath: string): boolean {
  return filePath.startsWith(`${SKILLS_ROOT}/`) && filePath.toLowerCase().endsWith(".md");
}

function skillMetadata(skill: SkillItem): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    source: "bot-mode",
    source_kind: "skill",
    slug: skill.slug,
    title: skill.title,
    summary: skill.summary,
    tools: skill.tools,
    bot_ids: skill.botIds,
    origin: skill.origin,
    review_state: skill.reviewState,
    updated_at: skill.updatedAt,
  };
  if (skill.importedFrom) metadata.imported_from = skill.importedFrom;
  if (skill.proposedByBotId) metadata.proposed_by_bot_id = skill.proposedByBotId;
  if (skill.createdAt) metadata.created_at = skill.createdAt;
  return metadata;
}

function itemFromSkillNote(note: BmFoundNote, instructions: string): SkillItem {
  const fields = note.fields;
  const slug = asString(fields.slug) || note.filePath.split("/").pop()?.replace(/\.md$/i, "") || "";
  const originRaw = asString(fields.origin);
  const origin: SkillOrigin = originRaw === "bot" || originRaw === "import" ? originRaw : "person";
  const reviewRaw = asString(fields.review_state);
  const reviewState: SkillReviewState = reviewRaw === "proposed" ? "proposed" : "confirmed";
  const updatedAt = asString(fields.updated_at) || note.updatedAt || new Date().toISOString();
  return {
    slug,
    filePath: note.filePath,
    permalink: note.permalink,
    title: asString(fields.title) || note.title || slug,
    summary: asString(fields.summary),
    instructions: instructions.trimEnd(),
    tools: uniqueStrings(asStringArray(fields.tools)),
    botIds: uniqueStrings(asStringArray(fields.bot_ids)),
    origin,
    reviewState,
    importedFrom: asNullableString(fields.imported_from),
    proposedByBotId: asNullableString(fields.proposed_by_bot_id),
    createdAt: asNullableString(fields.created_at),
    updatedAt,
  };
}

function compareSkills(a: SkillItem, b: SkillItem): number {
  const byTitle = a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  if (byTitle !== 0) return byTitle;
  return a.slug.localeCompare(b.slug);
}

export class BasicMemorySkillStore implements SkillStore {
  private readonly client: BasicMemoryClient;
  private readonly now: () => Date;

  constructor(client: BasicMemoryClient, now: () => Date = () => new Date()) {
    this.client = client;
    this.now = now;
  }

  private async readAllSkills(): Promise<SkillItem[]> {
    const found = await this.client.findNotes(SKILLS_ROOT, {
      filters: { source: "bot-mode", source_kind: "skill" },
      fields: SKILL_FIELDS,
    });
    const notes = found.filter((note) => isSkillPath(note.filePath));
    if (notes.length === 0) return [];
    const contentByPath = new Map<string, string>();
    try {
      const searched = await this.client.searchNotes("", { path: SKILLS_ROOT });
      for (const result of searched) contentByPath.set(result.filePath, result.content);
    } catch {
      // Search is a convenience for instructions; missing entries are read below.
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
    return notes
      .map((note) => itemFromSkillNote(note, contentByPath.get(note.filePath) ?? ""))
      .sort(compareSkills);
  }

  async all(): Promise<SkillItem[]> {
    return this.readAllSkills();
  }

  async search(query: string): Promise<SkillItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return this.all();
    const [found, searched] = await Promise.all([
      this.client.findNotes(SKILLS_ROOT, {
        filters: { source: "bot-mode", source_kind: "skill" },
        fields: SKILL_FIELDS,
      }),
      this.client.searchNotes(trimmed, { path: SKILLS_ROOT }),
    ]);
    const notesByPath = new Map(
      found.filter((note) => isSkillPath(note.filePath)).map((note) => [note.filePath, note]),
    );
    const items: SkillItem[] = [];
    for (const result of searched) {
      const note = notesByPath.get(result.filePath);
      if (!note) continue;
      items.push(itemFromSkillNote(note, result.content));
    }
    return items.sort(compareSkills);
  }

  async list(input: SkillListInput = {}): Promise<SkillItem[]> {
    const query = input.query?.trim() ?? "";
    const items = query ? await this.search(query) : await this.all();
    return items.filter((skill) => {
      if (input.reviewState && skill.reviewState !== input.reviewState) return false;
      if (input.botId && (skill.reviewState !== "confirmed" || !skill.botIds.includes(input.botId))) return false;
      return true;
    });
  }

  async get(slug: string): Promise<SkillItem | null> {
    const wanted = slug.trim();
    if (!wanted) return null;
    const all = await this.all();
    return all.find((skill) => skill.slug === wanted) ?? null;
  }

  private async writeSkill(skill: SkillItem, overwrite: boolean): Promise<SkillItem> {
    await this.client.writeNote({
      filePath: skill.filePath,
      title: skill.title,
      content: skill.instructions,
      noteType: "skill",
      tags: ["bot-mode", "skill"],
      metadata: skillMetadata(skill),
      overwrite,
    });
    return skill;
  }

  async create(input: SkillCreateRecord): Promise<SkillItem> {
    const slug = validateSlug(input.slug?.trim() || skillSlugFromTitle(input.title));
    const existing = await this.get(slug);
    if (existing) throw new BasicMemoryError(`A skill with slug "${slug}" already exists.`);
    const now = this.now().toISOString();
    const title = input.title.trim();
    const skill: SkillItem = {
      slug,
      filePath: skillFilePath(slug),
      permalink: "",
      title,
      summary: input.summary?.trim() ?? "",
      instructions: input.instructions.trim().slice(0, SKILL_INSTRUCTIONS_MAX_CHARS),
      tools: uniqueStrings(input.tools ?? []),
      botIds: uniqueStrings(input.botIds ?? []),
      origin: input.origin ?? "person",
      reviewState: input.reviewState ?? "confirmed",
      importedFrom: input.importedFrom ?? null,
      proposedByBotId: input.proposedByBotId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    await this.writeSkill(skill, false);
    const created = await this.get(slug);
    if (!created) throw new BasicMemoryError(`Skill was written but could not be read back: ${slug}`);
    return created;
  }

  async update(input: SkillUpdateInput): Promise<SkillItem> {
    const slug = validateSlug(input.slug);
    const current = await this.get(slug);
    if (!current) throw new BasicMemoryError(`Skill not found: ${slug}`);
    const next: SkillItem = {
      ...current,
      title: input.title !== undefined ? input.title.trim() : current.title,
      summary: input.summary !== undefined ? input.summary.trim() : current.summary,
      instructions:
        input.instructions !== undefined
          ? input.instructions.trim().slice(0, SKILL_INSTRUCTIONS_MAX_CHARS)
          : current.instructions,
      tools: input.tools !== undefined ? uniqueStrings(input.tools) : current.tools,
      botIds: input.botIds !== undefined ? uniqueStrings(input.botIds) : current.botIds,
      reviewState: input.reviewState ?? current.reviewState,
      updatedAt: this.now().toISOString(),
    };
    await this.writeSkill(next, true);
    const updated = await this.get(slug);
    if (!updated) throw new BasicMemoryError(`Skill was written but could not be read back: ${slug}`);
    return updated;
  }

  async remove(slug: string): Promise<void> {
    const wanted = validateSlug(slug);
    const current = await this.get(wanted);
    if (!current) throw new BasicMemoryError(`Skill not found: ${wanted}`);
    await this.client.deleteNote(current.filePath);
  }

  async status(): Promise<SkillStatus> {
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
      return { available: true, bin: this.client.bin, project: this.client.project, version, error: null };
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

export class DisabledSkillStore implements SkillStore {
  async status(): Promise<SkillStatus> {
    return {
      available: false,
      bin: resolveBmBin(),
      project: resolveBmSkillsProject(),
      version: null,
      error: "Skills are turned off on this machine (BOT_MODE_BM_DISABLED).",
    };
  }

  async all(): Promise<SkillItem[]> {
    return [];
  }

  async search(): Promise<SkillItem[]> {
    return [];
  }

  async list(): Promise<SkillItem[]> {
    return [];
  }

  async get(): Promise<SkillItem | null> {
    return null;
  }

  private disabled(): never {
    throw new BasicMemoryError("Skills are turned off on this machine (BOT_MODE_BM_DISABLED).");
  }

  async create(): Promise<SkillItem> {
    return this.disabled();
  }

  async update(): Promise<SkillItem> {
    return this.disabled();
  }

  async remove(): Promise<void> {
    return this.disabled();
  }
}

export function createSkillStore(): SkillStore {
  if (memoryDisabled()) return new DisabledSkillStore();
  return new BasicMemorySkillStore(new BasicMemoryClient({ project: resolveBmSkillsProject() }));
}

export { BasicMemoryError };
