import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { newThreadRequestSchema } from "./lib/new-thread-request";

/** Realtime channel published by every persisted mutation. */
export const BOT_MODE_CHANGED_CHANNEL = "bot-mode-changed";

export const MESSAGE_MAX_CHARS = 12000;

const id = z.string().trim().min(1).max(160);
const timestamp = z.number().int().nonnegative();

export const botSchema = z
  .object({
    id,
    name: z.string().min(1).max(120),
    role: z.string().max(120),
    instructions: z.string().max(16000),
    avatar: z.string().max(200).nullable(),
    memory: z.string().max(16000),
    order: z.number().int().nonnegative(),
    pinned: z.boolean(),
    isChief: z.boolean(),
    archived: z.boolean(),
    agentProviderId: id.nullable(),
    agentModel: id.nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .strict();
export type Bot = z.infer<typeof botSchema>;

/** An agent provider family that Bot Mode can run bots on. */
export const acpAgentSchema = z
  .object({
    id,
    displayName: z.string().min(1).max(200),
    enabled: z.boolean(),
    available: z.boolean(),
  })
  .strict();
export type AcpAgent = z.infer<typeof acpAgentSchema>;

export const acpAgentSetEnabledInputSchema = z
  .object({
    providerId: id,
    enabled: z.boolean(),
  })
  .strict();

export const botCreateInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    role: z.string().trim().max(120).default(""),
    instructions: z.string().max(16000).default(""),
    avatar: z.string().trim().max(200).nullable().default(null),
    memory: z.string().max(16000).default(""),
    agentProviderId: id.nullable().default(null),
    agentModel: id.nullable().default(null),
    pinned: z.boolean().default(false),
  })
  .strict();
export type BotCreateInput = z.infer<typeof botCreateInputSchema>;

export const botUpdateInputSchema = z
  .object({
    botId: id,
    name: z.string().trim().min(1).max(120).optional(),
    role: z.string().trim().max(120).optional(),
    instructions: z.string().max(16000).optional(),
    avatar: z.string().trim().max(200).nullable().optional(),
    memory: z.string().max(16000).optional(),
    order: z.number().int().nonnegative().optional(),
    pinned: z.boolean().optional(),
    isChief: z.boolean().optional(),
    archived: z.boolean().optional(),
    agentProviderId: id.nullable().optional(),
    agentModel: id.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).some((key) => key !== "botId"), {
    message: "Provide at least one field to update",
  });
export type BotUpdateInput = z.infer<typeof botUpdateInputSchema>;

export const botIdInputSchema = z.object({ botId: id }).strict();

export const botTemplateSchema = z
  .object({
    id: id,
    title: z.string().min(1).max(120),
    role: z.string().max(120),
    description: z.string().max(2000),
    avatar: z.string().max(200),
    instructions: z.string().max(16000),
  })
  .strict();
export type BotTemplate = z.infer<typeof botTemplateSchema>;

export const botDuplicateInputSchema = z
  .object({
    botId: id,
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export type BotDuplicateInput = z.infer<typeof botDuplicateInputSchema>;

export const conversationSummarySchema = z
  .object({
    threadId: id,
    isMain: z.boolean(),
    busy: z.boolean(),
    status: z.string().nullable(),
    title: z.string().nullable(),
    archived: z.boolean(),
  })
  .strict();

export const botConversationsOutputSchema = z
  .object({
    botId: id,
    mainThreadId: id.nullable(),
    conversations: z.array(conversationSummarySchema),
  })
  .strict();

export const threadIdInputSchema = z.object({ threadId: id }).strict();

export const threadBindingSchema = z
  .object({
    threadId: id,
    botId: id,
    isMain: z.boolean(),
  })
  .strict();
export type ThreadBinding = z.infer<typeof threadBindingSchema>;

export const threadMoveInputSchema = z.object({ threadId: id, botId: id }).strict();
export type ThreadMoveInput = z.infer<typeof threadMoveInputSchema>;

export const threadBindInputSchema = z
  .object({
    threadId: id,
    botId: id,
    isMain: z.boolean().optional(),
  })
  .strict();

export const threadUnbindOutputSchema = z
  .object({ ok: z.literal(true), removed: z.boolean() })
  .strict();

export const threadStartInputSchema = z
  .object({
    botId: id,
    request: newThreadRequestSchema,
    makeMain: z.boolean().optional(),
  })
  .strict();

export const threadStartOutputSchema = z.object({ threadId: id }).strict();

export const conversationSearchMatchSchema = z
  .object({
    kind: z.enum(["title", "bot", "user", "assistant"]),
    text: z.string(),
    createdAt: timestamp.nullable(),
  })
  .strict();
export type ConversationSearchMatch = z.infer<typeof conversationSearchMatchSchema>;

export const conversationSearchResultSchema = z
  .object({
    threadId: id,
    title: z.string(),
    updatedAt: timestamp.nullable(),
    pinned: z.boolean(),
    matches: z.array(conversationSearchMatchSchema),
  })
  .strict();
export type ConversationSearchResult = z.infer<typeof conversationSearchResultSchema>;

export const threadsSearchInputSchema = z
  .object({ query: z.string().trim().min(2).max(200) })
  .strict();

export const promptPreviewSectionSchema = z
  .object({
    id: z.enum(["bot", "tools"]),
    title: z.string(),
    text: z.string(),
  })
  .strict();

export const promptPreviewSchema = z
  .object({
    threadId: id,
    botId: id.nullable(),
    tools: z.array(z.string()),
    skills: z.array(z.string()),
    sections: z.array(promptPreviewSectionSchema),
  })
  .strict();
export type PromptPreview = z.infer<typeof promptPreviewSchema>;

export const proactivityFocusSchema = z
  .object({
    watch: z.string().trim().min(1).max(200),
    lookFor: z.string().trim().min(1).max(500),
  })
  .strict();
export type ProactivityFocus = z.infer<typeof proactivityFocusSchema>;

export const proactivitySchema = z
  .object({
    enabled: z.boolean(),
    focuses: z.array(proactivityFocusSchema).max(20),
  })
  .strict();
export type Proactivity = z.infer<typeof proactivitySchema>;

export const proactivitySetInputSchema = z
  .object({
    botId: id,
    enabled: z.boolean(),
    focuses: z.array(proactivityFocusSchema).max(20),
  })
  .strict();

export const botModeSettingsSchema = z
  .object({
    proactivityEnabled: z.boolean(),
    chiefBriefEnabled: z.boolean(),
    briefHour: z.number().int().min(0).max(23),
    briefDays: z.string().trim().min(1).max(60),
    checkinIntervalHours: z.number().positive().max(24 * 30),
  })
  .strict();
export type BotModeSettings = z.infer<typeof botModeSettingsSchema>;

export const DEFAULT_BOT_MODE_SETTINGS: BotModeSettings = {
  proactivityEnabled: true,
  chiefBriefEnabled: true,
  briefHour: 8,
  briefDays: "weekdays",
  checkinIntervalHours: 4,
};

export const DEFAULT_PROACTIVITY: Proactivity = { enabled: true, focuses: [] };

export const routineRunStatusSchema = z.enum(["running", "succeeded", "failed", "skipped"]);
export type RoutineRunStatus = z.infer<typeof routineRunStatusSchema>;

export const routineLastStatusSchema = z.enum(["idle", "running", "succeeded", "failed", "skipped"]);
export type RoutineLastStatus = z.infer<typeof routineLastStatusSchema>;

export const routineSchema = z
  .object({
    id,
    botId: id,
    name: z.string().trim().min(1).max(120),
    instruction: z.string().trim().min(1).max(4000),
    cron: z.string().trim().min(1).max(120),
    timezone: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
    nextRunAt: timestamp.nullable(),
    lastRunAt: timestamp.nullable(),
    lastStatus: routineLastStatusSchema,
    lastError: z.string().max(2000).nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .strict();
export type Routine = z.infer<typeof routineSchema>;

export const routineRunSchema = z
  .object({
    id,
    routineId: id,
    status: routineRunStatusSchema,
    startedAt: timestamp,
    finishedAt: timestamp.nullable(),
    error: z.string().max(2000).nullable(),
    threadId: id.nullable(),
  })
  .strict();
export type RoutineRun = z.infer<typeof routineRunSchema>;

export const routineCreateInputSchema = z
  .object({
    botId: id,
    name: z.string().trim().min(1).max(120),
    instruction: z.string().trim().min(1).max(4000),
    cron: z.string().trim().min(1).max(120),
    timezone: z.string().trim().min(1).max(80).default("UTC"),
    enabled: z.boolean().default(true),
  })
  .strict();
export type RoutineCreateInput = z.infer<typeof routineCreateInputSchema>;

export const routineUpdateInputSchema = z
  .object({
    routineId: id,
    name: z.string().trim().min(1).max(120).optional(),
    instruction: z.string().trim().min(1).max(4000).optional(),
    cron: z.string().trim().min(1).max(120).optional(),
    timezone: z.string().trim().min(1).max(80).optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).some((key) => key !== "routineId"), {
    message: "Provide at least one field to update",
  });
export type RoutineUpdateInput = z.infer<typeof routineUpdateInputSchema>;

export const routineIdInputSchema = z.object({ routineId: id }).strict();
export const routineRunsListInputSchema = z
  .object({ routineId: id, limit: z.number().int().min(1).max(100).optional() })
  .strict();
export const routineDeleteOutputSchema = z.object({ ok: z.literal(true), routineId: id }).strict();

export const settingsUpdateInputSchema = z
  .object({
    proactivityEnabled: z.boolean().optional(),
    chiefBriefEnabled: z.boolean().optional(),
    briefHour: z.number().int().min(0).max(23).optional(),
    briefDays: z.string().trim().min(1).max(60).optional(),
    checkinIntervalHours: z.number().positive().max(24 * 30).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one setting to update",
  });

export const needsYouKindSchema = z.enum(["approval", "decision", "blocked", "review"]);
export type NeedsYouKind = z.infer<typeof needsYouKindSchema>;

export const needsYouUrgencySchema = z.enum(["now", "today"]);
export type NeedsYouUrgency = z.infer<typeof needsYouUrgencySchema>;

export const needsYouStatusSchema = z.enum(["open", "resolved", "dismissed"]);
export type NeedsYouStatus = z.infer<typeof needsYouStatusSchema>;

export const needsYouItemSchema = z
  .object({
    id,
    botId: id.nullable(),
    threadId: id.nullable(),
    kind: needsYouKindSchema,
    urgency: needsYouUrgencySchema,
    title: z.string(),
    detail: z.string(),
    status: needsYouStatusSchema,
    createdAt: timestamp,
    resolvedAt: timestamp.nullable(),
  })
  .strict();
export type NeedsYouItem = z.infer<typeof needsYouItemSchema>;

export const needsYouListInputSchema = z
  .object({ status: needsYouStatusSchema.optional() })
  .strict();

export const needsYouAddInputSchema = z
  .object({
    botId: id.optional(),
    threadId: id.optional(),
    kind: needsYouKindSchema,
    urgency: needsYouUrgencySchema.optional(),
    title: z.string().trim().min(1).max(200),
    detail: z.string().max(8000).default(""),
  })
  .strict();
export type NeedsYouAddInput = z.infer<typeof needsYouAddInputSchema>;

export const needsYouResolveInputSchema = z
  .object({
    id,
    status: z.enum(["resolved", "dismissed"]),
  })
  .strict();

export const resolveNeedsYouResultSchema = z
  .object({ item: needsYouItemSchema })
  .strict();
export type ResolveNeedsYouResult = z.infer<typeof resolveNeedsYouResultSchema>;

export const reviewSchema = z
  .object({
    id,
    reviewerBotId: id,
    workerBotId: id,
    threadId: id,
    verdict: z.string(),
    notes: z.string(),
    createdAt: timestamp,
  })
  .strict();
export type Review = z.infer<typeof reviewSchema>;

export const reviewsRecordInputSchema = z
  .object({
    workerBotId: id,
    threadId: id,
    verdict: z.string().trim().min(1).max(80),
    notes: z.string().max(8000).default(""),
    notifyWorker: z.boolean().optional(),
  })
  .strict();
export type ReviewsRecordInput = z.infer<typeof reviewsRecordInputSchema>;

export const reviewNotificationSchema = z
  .object({
    requested: z.boolean(),
    notified: z.boolean(),
    delivery: z.enum(["sent", "queued"]).optional(),
    error: z.string().optional(),
  })
  .strict();

export const reviewRecordResultSchema = z
  .object({
    review: reviewSchema,
    notification: reviewNotificationSchema,
  })
  .strict();
export type ReviewRecordResult = z.infer<typeof reviewRecordResultSchema>;

export const reviewsListInputSchema = z
  .object({
    workerBotId: id.optional(),
    threadId: id.optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();

export const botMessageKindSchema = z.enum(["message", "review"]);
export type BotMessageKind = z.infer<typeof botMessageKindSchema>;

export const botMessageStatusSchema = z.enum(["pending", "sent", "queued", "failed"]);
export type BotMessageStatus = z.infer<typeof botMessageStatusSchema>;

export const botMessageSchema = z
  .object({
    id,
    fromBotId: id.nullable(),
    toBotId: id,
    fromThreadId: id.nullable(),
    toThreadId: id,
    kind: botMessageKindSchema,
    body: z.string(),
    status: botMessageStatusSchema,
    createdAt: timestamp,
  })
  .strict();
export type BotMessage = z.infer<typeof botMessageSchema>;

export const messagesListInputSchema = z
  .object({ limit: z.number().int().min(1).max(200).default(100) })
  .strict();

export const snapshotSchema = z
  .object({
    bots: z.array(botSchema),
    bindings: z.array(threadBindingSchema),
    needsYouOpenCount: z.number().int().nonnegative(),
    settings: botModeSettingsSchema,
    proactivity: z.record(id, proactivitySchema),
    routines: z.array(routineSchema),
    chiefId: id.nullable(),
  })
  .strict();
export type BotModeSnapshot = z.infer<typeof snapshotSchema>;

export const memoryScopeSchema = z.enum(["shared", "bot"]);
export type MemoryScope = z.infer<typeof memoryScopeSchema>;

export const memoryFormedBySchema = z.enum(["person", "bot", "import"]);
export type MemoryFormedBy = z.infer<typeof memoryFormedBySchema>;

export const memoryReviewStateSchema = z.enum(["confirmed", "unreviewed"]);
export type MemoryReviewState = z.infer<typeof memoryReviewStateSchema>;

export const memoryItemSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    filePath: z.string().min(1).max(400),
    permalink: z.string().max(400),
    title: z.string().max(200),
    content: z.string().max(20000),
    scope: memoryScopeSchema,
    botId: id.nullable(),
    formedBy: memoryFormedBySchema,
    reviewState: memoryReviewStateSchema,
    enabled: z.boolean(),
    edited: z.boolean(),
    sourceApp: z.string().max(160).nullable(),
    provenance: z.string().max(2000),
    observedAt: z.string().max(80).nullable(),
    createdAt: z.string().max(80).nullable(),
    updatedAt: z.string().max(80),
  })
  .strict();
export type MemoryItem = z.infer<typeof memoryItemSchema>;

export const memoryStatusOutputSchema = z
  .object({
    available: z.boolean(),
    bin: z.string(),
    project: z.string(),
    version: z.string().nullable(),
    error: z.string().nullable(),
    prompt: z.string(),
  })
  .strict();
export type MemoryStatus = z.infer<typeof memoryStatusOutputSchema>;

export const memoryListInputSchema = z
  .object({
    query: z.string().trim().max(200).optional(),
    scope: memoryScopeSchema.optional(),
    botId: id.nullable().optional(),
    reviewState: memoryReviewStateSchema.optional(),
    enabled: z.boolean().optional(),
    page: z.number().int().min(1).max(100000).default(1),
    pageSize: z.number().int().min(1).max(100).default(50),
  })
  .strict();
export type MemoryListInput = z.infer<typeof memoryListInputSchema>;

export const memoryListOutputSchema = z
  .object({
    items: z.array(memoryItemSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    hasMore: z.boolean(),
  })
  .strict();

export const memoryCreateInputSchema = z
  .object({
    content: z.string().trim().min(1).max(6000),
    scope: memoryScopeSchema.default("shared"),
    botId: id.nullable().optional(),
  })
  .strict()
  .refine((value) => value.scope !== "bot" || Boolean(value.botId), {
    message: "botId is required when scope is bot",
  });
export type MemoryCreateInput = z.infer<typeof memoryCreateInputSchema>;

export const memoryUpdateInputSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    content: z.string().trim().min(1).max(6000).optional(),
    enabled: z.boolean().optional(),
    reviewState: z.literal("confirmed").optional(),
  })
  .strict()
  .refine((value) => value.content !== undefined || value.enabled !== undefined || value.reviewState !== undefined, {
    message: "Provide at least one field to update",
  });
export type MemoryUpdateInput = z.infer<typeof memoryUpdateInputSchema>;

export const memoryDeleteInputSchema = z.object({ id: z.string().trim().min(1).max(160) }).strict();

export const memoryDeleteOutputSchema = z
  .object({ ok: z.literal(true), id: z.string().trim().min(1).max(160) })
  .strict();

export const memoryImportInputSchema = z
  .object({
    text: z.string().trim().min(1).max(200000),
    sourceApp: z.string().trim().max(80).optional(),
    botId: id.nullable().optional(),
  })
  .strict();
export type MemoryImportInput = z.infer<typeof memoryImportInputSchema>;

export const memoryImportOutputSchema = z
  .object({
    imported: z.array(memoryItemSchema),
    skipped: z.number().int().nonnegative(),
  })
  .strict();

export const memorySourceSyncStatusSchema = z.enum(["idle", "running", "succeeded", "error"]);
export type MemorySourceSyncStatus = z.infer<typeof memorySourceSyncStatusSchema>;

export const memorySourceSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    filePath: z.string().min(1).max(400),
    title: z.string().max(200),
    project: z.string().max(120),
    botId: id,
    enabled: z.boolean(),
    syncStatus: memorySourceSyncStatusSchema,
    lastSyncAt: z.string().max(80).nullable(),
    imported: z.number().int().nonnegative(),
    createdAt: z.string().max(80).nullable(),
    updatedAt: z.string().max(80),
  })
  .strict();
export type MemorySource = z.infer<typeof memorySourceSchema>;

export const memorySourcesListInputSchema = z.object({ botId: id.optional() }).strict();
export const memorySourcesListOutputSchema = z.object({ sources: z.array(memorySourceSchema) }).strict();

export const memorySourceAddInputSchema = z
  .object({
    botId: id,
    project: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(160).optional(),
  })
  .strict();
export type MemorySourceAddInput = z.infer<typeof memorySourceAddInputSchema>;

export const memorySourceIdInputSchema = z.object({ id: z.string().trim().min(1).max(160) }).strict();

export const memorySourceSetEnabledInputSchema = z
  .object({ id: z.string().trim().min(1).max(160), enabled: z.boolean() })
  .strict();

export const memoryProjectSchema = z
  .object({
    name: z.string().min(1).max(120),
    permalink: z.string().max(120),
    localPath: z.string().max(400),
    isDefault: z.boolean(),
  })
  .strict();
export type MemoryProject = z.infer<typeof memoryProjectSchema>;

export const memoryProjectsOutputSchema = z.object({ projects: z.array(memoryProjectSchema) }).strict();

// Skills.

export const skillOriginSchema = z.enum(["person", "bot", "import"]);
export type SkillOrigin = z.infer<typeof skillOriginSchema>;

export const skillReviewStateSchema = z.enum(["confirmed", "proposed"]);
export type SkillReviewState = z.infer<typeof skillReviewStateSchema>;

export const skillSlugSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/, "Use 2-40 lowercase letters, numbers or hyphens.");

export const skillItemSchema = z
  .object({
    slug: z.string(),
    filePath: z.string(),
    permalink: z.string(),
    title: z.string(),
    summary: z.string(),
    instructions: z.string(),
    tools: z.array(z.string()),
    botIds: z.array(id),
    origin: skillOriginSchema,
    reviewState: skillReviewStateSchema,
    importedFrom: z.string().nullable(),
    proposedByBotId: id.nullable(),
    createdAt: z.string().nullable(),
    updatedAt: z.string(),
  })
  .strict();
export type SkillItem = z.infer<typeof skillItemSchema>;

export const skillStatusOutputSchema = z
  .object({
    available: z.boolean(),
    bin: z.string(),
    project: z.string(),
    version: z.string().nullable(),
    error: z.string().nullable(),
  })
  .strict();
export type SkillStatus = z.infer<typeof skillStatusOutputSchema>;

export const skillListInputSchema = z
  .object({
    query: z.string().trim().max(200).optional(),
    botId: id.optional(),
    reviewState: skillReviewStateSchema.optional(),
  })
  .strict();
export type SkillListInput = z.infer<typeof skillListInputSchema>;

export const skillListOutputSchema = z
  .object({ skills: z.array(skillItemSchema), total: z.number().int().nonnegative() })
  .strict();

export const skillGetInputSchema = z.object({ slug: skillSlugSchema }).strict();

export const skillCreateInputSchema = z
  .object({
    slug: skillSlugSchema.optional(),
    title: z.string().trim().min(1).max(120),
    summary: z.string().trim().max(300).default(""),
    instructions: z.string().trim().min(1).max(20000),
    tools: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
    botIds: z.array(id).max(200).default([]),
  })
  .strict();
export type SkillCreateInput = z.infer<typeof skillCreateInputSchema>;

export const skillUpdateInputSchema = z
  .object({
    slug: skillSlugSchema,
    title: z.string().trim().min(1).max(120).optional(),
    summary: z.string().trim().max(300).optional(),
    instructions: z.string().trim().min(1).max(20000).optional(),
    tools: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    botIds: z.array(id).max(200).optional(),
    reviewState: z.literal("confirmed").optional(),
  })
  .strict();
export type SkillUpdateInput = z.infer<typeof skillUpdateInputSchema>;

export const skillDeleteInputSchema = z.object({ slug: skillSlugSchema }).strict();
export const skillDeleteOutputSchema = z.object({ ok: z.literal(true), slug: z.string() }).strict();

// Agent tool parameter schemas.

export const botGetMemoriesToolInputSchema = z
  .object({
    query: z.string().trim().max(200).optional().describe("Optional words to search memory for."),
    limit: z.number().int().min(1).max(50).default(20).describe("Maximum memories to return (1-50, default 20)."),
  })
  .strict();

export const botRememberPersonalFactToolInputSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1)
      .max(6000)
      .describe("A fact the user explicitly asked you to remember, in their words."),
  })
  .strict();

export const botSaveObservedMemoryToolInputSchema = z
  .object({
    content: z.string().trim().min(1).max(6000).describe("A fact you noticed that the user has not confirmed yet."),
    sourceApp: z.string().trim().max(80).optional().describe("Where the fact came from, if it names a source or app."),
    provenance: z.string().max(2000).optional().describe("Optional short provenance note."),
  })
  .strict();

export const botManageMemoryActionSchema = z.enum([
  "update",
  "turn_off",
  "turn_on",
  "add_source",
  "sync_source",
  "remove_source",
  "pause_source",
  "resume_source",
  "get_prompt",
  "bring_over",
]);
export type BotManageMemoryAction = z.infer<typeof botManageMemoryActionSchema>;

export const botManageMemoryToolInputSchema = z
  .object({
    action: botManageMemoryActionSchema.describe("What to do with memory."),
    memoryId: z.string().trim().min(1).max(160).optional().describe("Memory id for update, turn_off or turn_on."),
    content: z.string().trim().min(1).max(6000).optional().describe("Replacement words for update."),
    sourceId: z.string().trim().min(1).max(160).optional().describe("Memory source id for source actions."),
    project: z.string().trim().min(1).max(120).optional().describe("Basic Memory project name for add_source."),
    title: z.string().trim().min(1).max(160).optional().describe("Optional source title for add_source."),
    text: z.string().trim().min(1).max(200000).optional().describe("Memories text for bring_over."),
    sourceApp: z.string().trim().max(80).optional().describe("Assistant name for bring_over provenance."),
  })
  .strict();

export const botListSkillsToolInputSchema = z
  .object({
    query: z.string().trim().max(200).optional().describe("Optional words to filter skills by."),
    limit: z.number().int().min(1).max(50).default(20).describe("Maximum skills to return (1-50, default 20)."),
  })
  .strict();

export const botReadSkillToolInputSchema = z
  .object({
    slug: skillSlugSchema.describe("The skill's slug, shown after /."),
  })
  .strict();

export const botWriteSkillToolInputSchema = z
  .object({
    slug: skillSlugSchema.optional().describe("Optional command name; derived from the title when omitted."),
    title: z.string().trim().min(1).max(120).describe("Short skill title."),
    summary: z.string().trim().max(300).optional().describe("One line shown beside the skill."),
    instructions: z.string().trim().min(1).max(20000).describe("What the Bot is told when the skill is used."),
    tools: z.array(z.string().trim().min(1).max(120)).max(50).optional().describe("Actions it needs, as app/tool."),
  })
  .strict();

export const botListToolInputSchema = z.object({}).strict();

export const botMessageToolInputSchema = z
  .object({
    recipient: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .describe("Recipient bot id or exact bot name."),
    message: z
      .string()
      .trim()
      .min(1)
      .max(MESSAGE_MAX_CHARS)
      .describe("Message text to deliver to the other bot."),
    threadId: id
      .optional()
      .describe("Optional recipient conversation/thread id; defaults to the recipient's main conversation."),
  })
  .strict();

export const botNeedsYouToolInputSchema = z
  .object({
    kind: needsYouKindSchema.describe("Why the user's attention is needed."),
    urgency: needsYouUrgencySchema
      .optional()
      .describe("now (a decision or risk that cannot wait) or today (the default)."),
    title: z.string().trim().min(1).max(200).describe("Short summary of what needs the user."),
    detail: z.string().max(8000).optional().describe("Optional context the user or Chief of Staff needs."),
  })
  .strict();

export const botReadThreadToolInputSchema = z
  .object({
    threadId: id.describe("Conversation/thread id to read."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(20)
      .describe("Maximum recent timeline rows to return (1-50, default 20)."),
  })
  .strict();

export const botReviewToolInputSchema = z
  .object({
    workerBotId: id.describe("Worker bot id (from bot_mode_list_bots)."),
    threadId: id.describe("Worker conversation/thread id being reviewed."),
    verdict: z.string().trim().min(1).max(80).describe("Short QA verdict, e.g. pass, needs-work, blocked."),
    notes: z.string().max(8000).optional().describe("Review notes and concrete feedback."),
    notifyWorker: z.boolean().optional().describe("Send the verdict to the worker bot's reviewed conversation."),
  })
  .strict();

export const botResolveNeedsYouToolInputSchema = z
  .object({
    id: id.describe("Needs-you item id."),
    status: z.enum(["resolved", "dismissed"]).describe("Resolution to apply."),
  })
  .strict();

export const artifactKindSchema = z.enum(["document", "slides", "dashboard", "sheet", "diagram", "page"]);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

export const artifactVisibilitySchema = z.enum(["private", "organization", "public"]);
export type ArtifactVisibility = z.infer<typeof artifactVisibilitySchema>;

export const artifactListViewSchema = z.enum(["all", "mine", "shared", "pinned"]);
export type ArtifactListView = z.infer<typeof artifactListViewSchema>;

export const artifactAuthorKindSchema = z.enum(["person", "bot"]);
export type ArtifactAuthorKind = z.infer<typeof artifactAuthorKindSchema>;

export const artifactAuthorSchema = z
  .object({
    kind: artifactAuthorKindSchema,
    id: id.nullable(),
    name: z.string().max(200).nullable(),
  })
  .strict();
export type ArtifactAuthor = z.infer<typeof artifactAuthorSchema>;

export const artifactSourceSchema = z
  .object({
    threadId: id.nullable(),
    botId: id.nullable(),
  })
  .strict();
export type ArtifactSource = z.infer<typeof artifactSourceSchema>;

export const artifactSummarySchema = z
  .object({
    id,
    title: z.string().min(1).max(200),
    kind: artifactKindSchema,
    visibility: artifactVisibilitySchema,
    pinned: z.boolean(),
    author: artifactAuthorSchema,
    source: artifactSourceSchema,
    currentVersion: z.number().int().positive(),
    versionCount: z.number().int().positive(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .strict();
export type ArtifactSummary = z.infer<typeof artifactSummarySchema>;

export const artifactSchema = z
  .object({
    summary: artifactSummarySchema,
    content: z.record(z.string(), z.unknown()),
  })
  .strict();
export type Artifact = z.infer<typeof artifactSchema>;

export const artifactVersionSchema = z
  .object({
    artifactId: id,
    version: z.number().int().positive(),
    content: z.record(z.string(), z.unknown()),
    author: artifactAuthorSchema,
    note: z.string().max(500).nullable(),
    restoredFrom: z.number().int().positive().nullable(),
    current: z.boolean(),
    createdAt: timestamp,
  })
  .strict();
export type ArtifactVersion = z.infer<typeof artifactVersionSchema>;

export const artifactVersionEntrySchema = z
  .object({
    version: z.number().int().positive(),
    author: artifactAuthorSchema,
    note: z.string().max(500).nullable(),
    restoredFrom: z.number().int().positive().nullable(),
    current: z.boolean(),
    createdAt: timestamp,
  })
  .strict();
export type ArtifactVersionEntry = z.infer<typeof artifactVersionEntrySchema>;

export const artifactGrantSchema = z
  .object({
    who: z.string().min(1).max(320),
    role: z.enum(["viewer", "editor"]),
    kind: z.enum(["member", "team", "invited"]),
  })
  .strict();
export type ArtifactGrant = z.infer<typeof artifactGrantSchema>;

export const artifactCommentSchema = z
  .object({
    id,
    artifactId: id,
    version: z.number().int().positive().nullable(),
    parentId: id.nullable(),
    author: artifactAuthorSchema,
    body: z.string().min(1).max(8000),
    quote: z.string().max(4000).nullable(),
    createdAt: timestamp,
    resolvedAt: timestamp.nullable(),
  })
  .strict();
export type ArtifactComment = z.infer<typeof artifactCommentSchema>;

export const artifactEditSchema = z
  .object({
    old: z.string().min(1),
    new: z.string(),
  })
  .strict();

export const artifactPatchOperationSchema = z
  .object({
    op: z.enum(["add", "remove", "replace", "move", "copy", "test"]),
    path: z.string().max(2000),
    from: z.string().max(2000).optional(),
    value: z.unknown().optional(),
  })
  .strict();

export const artifactListInputSchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    kind: artifactKindSchema.optional(),
    view: artifactListViewSchema.default("all"),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .strict();
export type ArtifactListInput = z.infer<typeof artifactListInputSchema>;

export const artifactListOutputSchema = z
  .object({
    items: z.array(artifactSummarySchema),
    total: z.number().int().nonnegative(),
  })
  .strict();

export const artifactGetInputSchema = z
  .object({
    artifactId: id,
    version: z.number().int().positive().optional(),
  })
  .strict();
export type ArtifactGetInput = z.infer<typeof artifactGetInputSchema>;

export const artifactDetailSchema = z
  .object({
    artifact: artifactSummarySchema,
    version: artifactVersionSchema,
    versions: z.array(artifactVersionEntrySchema),
    comments: z.array(artifactCommentSchema),
    grants: z.array(artifactGrantSchema),
  })
  .strict();
export type ArtifactDetail = z.infer<typeof artifactDetailSchema>;

export const artifactCreateInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    kind: artifactKindSchema,
    content: z.record(z.string(), z.unknown()),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type ArtifactCreateInput = z.infer<typeof artifactCreateInputSchema>;

export const artifactRewriteInputSchema = z
  .object({
    artifactId: id,
    ifVersion: z.number().int().positive(),
    content: z.record(z.string(), z.unknown()),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactEditInputSchema = z
  .object({
    artifactId: id,
    ifVersion: z.number().int().positive(),
    edits: z.array(artifactEditSchema).min(1).max(100),
    file: z.string().min(1).max(500).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactPatchInputSchema = z
  .object({
    artifactId: id,
    ifVersion: z.number().int().positive(),
    operations: z.array(artifactPatchOperationSchema).min(1).max(1000),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactRenameInputSchema = z
  .object({
    artifactId: id,
    title: z.string().trim().min(1).max(200),
  })
  .strict();

export const artifactRestoreInputSchema = z
  .object({
    artifactId: id,
    version: z.number().int().positive(),
    ifVersion: z.number().int().positive(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactPinInputSchema = z
  .object({
    artifactId: id,
    pinned: z.boolean(),
  })
  .strict();

export const artifactShareInputSchema = z
  .object({
    artifactId: id,
    visibility: artifactVisibilitySchema.optional(),
    add: z
      .array(
        z
          .object({
            who: z.string().trim().min(1).max(320),
            role: z.enum(["viewer", "editor"]),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    remove: z.array(z.string().trim().min(1).max(320)).max(50).optional(),
  })
  .strict();
export type ArtifactShareInput = z.infer<typeof artifactShareInputSchema>;

export const artifactWriteOutputSchema = z
  .object({
    artifact: artifactSummarySchema,
    version: artifactVersionSchema,
  })
  .strict();
export type ArtifactWriteOutput = z.infer<typeof artifactWriteOutputSchema>;

export const artifactShareOutputSchema = z
  .object({
    artifact: artifactSummarySchema,
    grants: z.array(artifactGrantSchema),
  })
  .strict();

export const artifactDeleteOutputSchema = z
  .object({
    ok: z.literal(true),
    artifactId: id,
  })
  .strict();

export const artifactDuplicateInputSchema = z
  .object({
    artifactId: id,
    title: z.string().trim().min(1).max(200).optional(),
    version: z.number().int().positive().optional(),
  })
  .strict();

export const artifactExportInputSchema = z
  .object({
    artifactId: id,
    format: z.enum(["pdf", "docx", "markdown", "pptx", "png", "xlsx", "csv", "svg", "html"]),
    version: z.number().int().positive().optional(),
  })
  .strict();

export const artifactExportOutputSchema = z
  .object({
    artifactId: id,
    version: z.number().int().positive(),
    name: z.string().min(1).max(300),
    mimeType: z.string().min(1).max(200),
    sizeBytes: z.number().int().nonnegative(),
    url: z.string().min(1).max(1000),
  })
  .strict();

export const artifactCommentAddInputSchema = z
  .object({
    artifactId: id,
    body: z.string().trim().min(1).max(8000),
    version: z.number().int().positive().optional(),
    parentId: id.optional(),
    quote: z.string().max(4000).optional(),
  })
  .strict();

export const artifactCommentResolveInputSchema = z
  .object({
    commentId: id,
    resolved: z.boolean(),
  })
  .strict();

export const artifactCommentDeleteInputSchema = z
  .object({
    commentId: id,
  })
  .strict();

export const artifactCommentDeleteOutputSchema = z
  .object({
    ok: z.literal(true),
    commentId: id,
  })
  .strict();

export const artifactIdInputSchema = z.object({ artifactId: id }).strict();

export const artifactCreateToolInputSchema = z
  .object({
    kind: artifactKindSchema.describe("document, slides, dashboard, sheet, diagram or page."),
    title: z.string().trim().min(1).max(200),
    content: z.record(z.string(), z.unknown()).describe("The kind's own JSON content document."),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactEditToolInputSchema = z
  .object({
    id: id,
    if_version: z.number().int().positive(),
    edits: z.array(artifactEditSchema).min(1).max(100),
    file: z.string().min(1).max(500).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactRewriteToolInputSchema = z
  .object({
    id: id,
    if_version: z.number().int().positive(),
    content: z.record(z.string(), z.unknown()),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactPatchToolInputSchema = z
  .object({
    id: id,
    if_version: z.number().int().positive(),
    operations: z.array(artifactPatchOperationSchema).min(1).max(1000),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactRenameToolInputSchema = z
  .object({
    id: id,
    title: z.string().trim().min(1).max(200),
  })
  .strict();

export const artifactReadToolInputSchema = z
  .object({
    id: id,
    version: z.number().int().positive().optional(),
  })
  .strict();

export const artifactListToolInputSchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    kind: artifactKindSchema.optional(),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();

export const artifactVersionsToolInputSchema = z.object({ id: id }).strict();

export const artifactRestoreToolInputSchema = z
  .object({
    id: id,
    version: z.number().int().positive(),
    if_version: z.number().int().positive(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const artifactExportToolInputSchema = z
  .object({
    id: id,
    format: z.enum(["pdf", "docx", "markdown", "pptx", "png", "xlsx", "csv", "svg", "html"]),
    version: z.number().int().positive().optional(),
  })
  .strict();

export const artifactShareToolInputSchema = z
  .object({
    id: id,
    visibility: artifactVisibilitySchema.optional(),
    add: z
      .array(
        z
          .object({
            who: z.string().trim().min(1).max(320),
            role: z.enum(["viewer", "editor"]),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    remove: z.array(z.string().trim().min(1).max(320)).max(50).optional(),
  })
  .strict();

export const artifactPinToolInputSchema = z
  .object({
    id: id,
    pinned: z.boolean(),
  })
  .strict();

export const artifactManageToolInputSchema = z
  .object({
    action: z.enum(["delete", "duplicate", "request_access", "requests", "decline_request"]),
    id: id,
    title: z.string().trim().min(1).max(200).optional(),
    version: z.number().int().positive().optional(),
    role: z.enum(["viewer", "editor"]).optional(),
    message: z.string().max(1000).optional(),
    request_id: z.string().min(1).max(200).optional(),
  })
  .strict();

export const appToolEffectSchema = z.enum(["read", "write"]);
export const appToolSchema = z
  .object({
    name: z.string().min(1).max(200),
    ref: z.string().min(1).max(300),
    description: z.string().max(4000),
    effect: appToolEffectSchema,
    destructive: z.boolean(),
  })
  .strict();
export type AppTool = z.infer<typeof appToolSchema>;

export const appSourceSchema = z.enum(["custom", "catalogue"]);
export const appStatusSchema = z.enum(["connected", "not-connected", "needs-attention"]);
export const appSchema = z
  .object({
    id,
    title: z.string().min(1).max(120),
    url: z.string().min(1).max(2000),
    source: appSourceSchema,
    vendor: z.string().max(120),
    summary: z.string().max(2000),
    enabled: z.boolean(),
    status: appStatusSchema,
    hasCredential: z.boolean(),
    tools: z.array(appToolSchema),
    skippedTools: z.array(z.string().max(200)),
    botIds: z.array(id),
    toolsRefreshedAt: timestamp.nullable(),
    lastError: z.string().max(2000).nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .strict();
export type App = z.infer<typeof appSchema>;

const appHeaderName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9-]+$/, "Header names may contain only letters, numbers and dashes.");
export const appHeadersSchema = z.record(appHeaderName, z.string().max(4000));
export type AppHeaders = z.infer<typeof appHeadersSchema>;

const appUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .url()
  .refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  }, "URL must start with http:// or https://.");

export const appListInputSchema = z
  .object({ search: z.string().trim().max(200).optional() })
  .strict();
export type AppListInput = z.infer<typeof appListInputSchema>;
export const appCreateInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    url: appUrlSchema,
    headers: appHeadersSchema.optional(),
    vendor: z.string().trim().max(120).optional(),
    summary: z.string().trim().max(2000).optional(),
    enabled: z.boolean().optional(),
    botIds: z.array(id).max(200).optional(),
  })
  .strict();
export type AppCreateInput = z.infer<typeof appCreateInputSchema>;
export const appUpdateInputSchema = z
  .object({
    appId: id,
    title: z.string().trim().min(1).max(120).optional(),
    url: appUrlSchema.optional(),
    headers: appHeadersSchema.nullable().optional(),
    enabled: z.boolean().optional(),
    botIds: z.array(id).max(200).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.url !== undefined ||
      value.headers !== undefined ||
      value.enabled !== undefined ||
      value.botIds !== undefined,
    "Provide at least one app field to update.",
  );
export type AppUpdateInput = z.infer<typeof appUpdateInputSchema>;
export const appIdInputSchema = z.object({ appId: id }).strict();
export const appDeleteOutputSchema = z.object({ ok: z.literal(true), appId: id }).strict();

export const chiefRouteSchema = z.enum(["chief", "direct"]);
export type ChiefRoute = z.infer<typeof chiefRouteSchema>;

export const chiefCoverageEntrySchema = z
  .object({ botId: id, covered: z.boolean(), route: chiefRouteSchema })
  .strict();
export type ChiefCoverageEntry = z.infer<typeof chiefCoverageEntrySchema>;

export const chiefAppEntrySchema = z
  .object({ appId: id, title: z.string(), enabled: z.boolean() })
  .strict();
export type ChiefAppEntry = z.infer<typeof chiefAppEntrySchema>;

export const chiefInstructionVersionSchema = z
  .object({
    version: z.number().int().positive(),
    text: z.string().max(16000),
    createdAt: timestamp,
    note: z.string().max(200),
  })
  .strict();
export type ChiefInstructionVersion = z.infer<typeof chiefInstructionVersionSchema>;

export const chiefLookTriggerSchema = z.enum(["schedule", "brief", "look-now", "bot-raised"]);
export type ChiefLookTrigger = z.infer<typeof chiefLookTriggerSchema>;

export const chiefLookSchema = z
  .object({
    id,
    trigger: chiefLookTriggerSchema,
    startedAt: timestamp,
    finishedAt: timestamp.nullable(),
    bots: z.array(id),
    raised: z.array(
      z.object({ botId: id.nullable(), title: z.string(), heldBack: z.boolean() }).strict(),
    ),
    note: z.string().max(2000),
  })
  .strict();
export type ChiefLook = z.infer<typeof chiefLookSchema>;

export const chiefHeldBackItemSchema = z
  .object({
    id,
    botId: id.nullable(),
    kind: needsYouKindSchema,
    title: z.string(),
    detail: z.string(),
    createdAt: timestamp,
    raised: z.boolean(),
  })
  .strict();
export type ChiefHeldBackItem = z.infer<typeof chiefHeldBackItemSchema>;

export const chiefStateSchema = z
  .object({
    botId: id.nullable(),
    paused: z.boolean(),
    intervalHours: z.number().positive().max(24 * 30),
    briefEnabled: z.boolean(),
    briefHour: z.number().int().min(0).max(23),
    briefDays: z.string().max(60),
    lastLookAt: timestamp.nullable(),
    nextLookAt: timestamp.nullable(),
    coverage: z.array(chiefCoverageEntrySchema),
    apps: z.array(chiefAppEntrySchema),
    instructions: z.string().max(16000),
    instructionVersion: z.number().int().positive(),
    instructionVersions: z.array(chiefInstructionVersionSchema),
  })
  .strict();
export type ChiefState = z.infer<typeof chiefStateSchema>;

export const chiefScheduleUpdateInputSchema = z
  .object({
    paused: z.boolean().optional(),
    intervalHours: z.number().positive().max(24 * 30).optional(),
    briefEnabled: z.boolean().optional(),
    briefHour: z.number().int().min(0).max(23).optional(),
    briefDays: z.string().trim().min(1).max(60).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one schedule field to update.",
  });
export type ChiefScheduleUpdateInput = z.infer<typeof chiefScheduleUpdateInputSchema>;

export const chiefCoverageUpdateInputSchema = z
  .object({ bots: z.array(chiefCoverageEntrySchema).min(1) })
  .strict();
export type ChiefCoverageUpdateInput = z.infer<typeof chiefCoverageUpdateInputSchema>;

export const chiefAppsUpdateInputSchema = z
  .object({
    apps: z
      .array(z.object({ appId: id, enabled: z.boolean() }).strict())
      .min(1),
  })
  .strict();
export type ChiefAppsUpdateInput = z.infer<typeof chiefAppsUpdateInputSchema>;

export const chiefInstructionsSaveInputSchema = z
  .object({
    text: z.string().trim().min(1).max(16000),
    note: z.string().trim().max(200).optional(),
  })
  .strict();
export type ChiefInstructionsSaveInput = z.infer<typeof chiefInstructionsSaveInputSchema>;

export const chiefInstructionsRestoreInputSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
export type ChiefInstructionsRestoreInput = z.infer<typeof chiefInstructionsRestoreInputSchema>;

export const chiefHeldBackRaiseInputSchema = z.object({ itemId: id }).strict();
export type ChiefHeldBackRaiseInput = z.infer<typeof chiefHeldBackRaiseInputSchema>;

export const chiefTaskInFlightSchema = z
  .object({
    botId: id,
    botName: z.string(),
    threadId: id,
    title: z.string().nullable(),
    busy: z.boolean(),
    status: z.string().nullable(),
  })
  .strict();
export type ChiefTaskInFlight = z.infer<typeof chiefTaskInFlightSchema>;

export const chiefTasksSchema = z
  .object({
    needsYou: z.array(needsYouItemSchema),
    beingHandled: z.array(chiefTaskInFlightSchema),
    doneToday: z.array(needsYouItemSchema),
  })
  .strict();
export type ChiefTasks = z.infer<typeof chiefTasksSchema>;

export const chiefMadeItemSchema = z
  .object({
    artifactId: id,
    title: z.string(),
    kind: artifactKindSchema,
    botId: id.nullable(),
    botName: z.string().nullable(),
    updatedAt: timestamp,
  })
  .strict();
export type ChiefMadeItem = z.infer<typeof chiefMadeItemSchema>;

export const chiefMadeOutputSchema = z
  .object({ items: z.array(chiefMadeItemSchema) })
  .strict();
export type ChiefMadeOutput = z.infer<typeof chiefMadeOutputSchema>;

export const botManageChiefToolInputSchema = z
  .object({
    action: z.enum([
      "get",
      "set_coverage",
      "set_schedule",
      "set_apps",
      "set_instructions",
      "reset_instructions",
      "raise_held_back",
    ]),
    itemId: id.optional(),
    bots: z.array(chiefCoverageEntrySchema).optional(),
    paused: z.boolean().optional(),
    intervalHours: z.number().positive().max(24 * 30).optional(),
    apps: z.array(z.object({ appId: id, enabled: z.boolean() }).strict()).optional(),
    instructions: z.string().trim().min(1).max(16000).optional(),
  })
  .strict();

export const activityKindSchema = z.enum([
  "needs-you",
  "approval",
  "review",
  "message",
  "artifact",
  "routine",
  "look",
]);
export type ActivityKind = z.infer<typeof activityKindSchema>;

export const activityItemSchema = z
  .object({
    id,
    kind: activityKindSchema,
    at: timestamp,
    botId: id.nullable(),
    botName: z.string().nullable(),
    title: z.string(),
    detail: z.string(),
    threadId: id.nullable(),
  })
  .strict();
export type ActivityItem = z.infer<typeof activityItemSchema>;

export const activityListInputSchema = z
  .object({
    botId: id.optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();
export type ActivityListInput = z.infer<typeof activityListInputSchema>;

export const activityListOutputSchema = z
  .object({ items: z.array(activityItemSchema) })
  .strict();
export type ActivityListOutput = z.infer<typeof activityListOutputSchema>;

export const rpcContract = defineRpcContract({
  snapshot: { input: z.null(), output: snapshotSchema },
  "bots.create": { input: botCreateInputSchema, output: botSchema },
  "bots.update": { input: botUpdateInputSchema, output: botSchema },
  "bots.remove": {
    input: botIdInputSchema,
    output: z.object({ ok: z.literal(true), botId: id, unboundThreadIds: z.array(id) }).strict(),
  },
  "bots.get": { input: botIdInputSchema, output: botSchema },
  "bots.list": { input: z.null(), output: z.array(botSchema) },
  "bots.templates": { input: z.null(), output: z.array(botTemplateSchema) },
  "bots.duplicate": { input: botDuplicateInputSchema, output: botSchema },
  "bots.conversations": { input: botIdInputSchema, output: botConversationsOutputSchema },
  "agents.list": { input: z.null(), output: z.array(acpAgentSchema) },
  "agents.setEnabled": { input: acpAgentSetEnabledInputSchema, output: z.array(acpAgentSchema) },
  "threads.bind": { input: threadBindInputSchema, output: threadBindingSchema },
  "threads.unbind": { input: threadIdInputSchema, output: threadUnbindOutputSchema },
  "threads.move": { input: threadMoveInputSchema, output: threadBindingSchema },
  "threads.start": { input: threadStartInputSchema, output: threadStartOutputSchema },
  "threads.search": { input: threadsSearchInputSchema, output: z.array(conversationSearchResultSchema) },
  "threads.promptPreview": { input: threadIdInputSchema, output: promptPreviewSchema },
  "needsYou.list": { input: needsYouListInputSchema, output: z.array(needsYouItemSchema) },
  "needsYou.add": { input: needsYouAddInputSchema, output: needsYouItemSchema },
  "needsYou.resolve": { input: needsYouResolveInputSchema, output: resolveNeedsYouResultSchema },
  "proactivity.get": { input: botIdInputSchema, output: proactivitySchema },
  "chief.state": { input: z.null(), output: chiefStateSchema },
  "chief.schedule.set": { input: chiefScheduleUpdateInputSchema, output: chiefStateSchema },
  "chief.coverage.set": { input: chiefCoverageUpdateInputSchema, output: chiefStateSchema },
  "chief.apps.set": { input: chiefAppsUpdateInputSchema, output: chiefStateSchema },
  "chief.instructions.save": { input: chiefInstructionsSaveInputSchema, output: chiefStateSchema },
  "chief.instructions.restore": { input: chiefInstructionsRestoreInputSchema, output: chiefStateSchema },
  "chief.instructions.reset": { input: z.null(), output: chiefStateSchema },
  "chief.lookNow": { input: z.null(), output: chiefLookSchema },
  "chief.looks.list": { input: z.null(), output: z.array(chiefLookSchema) },
  "chief.heldBack.list": { input: z.null(), output: z.array(chiefHeldBackItemSchema) },
  "chief.heldBack.raise": { input: chiefHeldBackRaiseInputSchema, output: needsYouItemSchema },
  "chief.tasks.list": { input: z.null(), output: chiefTasksSchema },
  "chief.made.list": { input: z.null(), output: chiefMadeOutputSchema },
  "activity.list": { input: activityListInputSchema, output: activityListOutputSchema },
  "proactivity.set": { input: proactivitySetInputSchema, output: proactivitySchema },
  "routines.list": { input: z.null(), output: z.array(routineSchema) },
  "routines.create": { input: routineCreateInputSchema, output: routineSchema },
  "routines.update": { input: routineUpdateInputSchema, output: routineSchema },
  "routines.delete": { input: routineIdInputSchema, output: routineDeleteOutputSchema },
  "routines.pause": { input: routineIdInputSchema, output: routineSchema },
  "routines.resume": { input: routineIdInputSchema, output: routineSchema },
  "routines.run": { input: routineIdInputSchema, output: routineRunSchema },
  "routines.runs": { input: routineRunsListInputSchema, output: z.array(routineRunSchema) },
  "settings.get": { input: z.null(), output: botModeSettingsSchema },
  "settings.update": { input: settingsUpdateInputSchema, output: botModeSettingsSchema },
  "reviews.record": { input: reviewsRecordInputSchema, output: reviewRecordResultSchema },
  "reviews.list": { input: reviewsListInputSchema, output: z.array(reviewSchema) },
  "messages.list": { input: messagesListInputSchema, output: z.array(botMessageSchema) },
  "memory.status": { input: z.null(), output: memoryStatusOutputSchema },
  "memory.list": { input: memoryListInputSchema, output: memoryListOutputSchema },
  "memory.create": { input: memoryCreateInputSchema, output: memoryItemSchema },
  "memory.update": { input: memoryUpdateInputSchema, output: memoryItemSchema },
  "memory.delete": { input: memoryDeleteInputSchema, output: memoryDeleteOutputSchema },
  "memory.import": { input: memoryImportInputSchema, output: memoryImportOutputSchema },
  "memory.projects": { input: z.null(), output: memoryProjectsOutputSchema },
  "memory.sources.list": { input: memorySourcesListInputSchema, output: memorySourcesListOutputSchema },
  "memory.sources.add": { input: memorySourceAddInputSchema, output: memorySourceSchema },
  "memory.sources.sync": { input: memorySourceIdInputSchema, output: memorySourceSchema },
  "memory.sources.setEnabled": { input: memorySourceSetEnabledInputSchema, output: memorySourceSchema },
  "memory.sources.remove": { input: memorySourceIdInputSchema, output: memoryDeleteOutputSchema },
  "skills.status": { input: z.null(), output: skillStatusOutputSchema },
  "skills.list": { input: skillListInputSchema, output: skillListOutputSchema },
  "skills.get": { input: skillGetInputSchema, output: skillItemSchema },
  "skills.create": { input: skillCreateInputSchema, output: skillItemSchema },
  "skills.update": { input: skillUpdateInputSchema, output: skillItemSchema },
  "skills.delete": { input: skillDeleteInputSchema, output: skillDeleteOutputSchema },
  "artifacts.list": { input: artifactListInputSchema, output: artifactListOutputSchema },
  "artifacts.get": { input: artifactGetInputSchema, output: artifactDetailSchema },
  "artifacts.create": { input: artifactCreateInputSchema, output: artifactWriteOutputSchema },
  "artifacts.rewrite": { input: artifactRewriteInputSchema, output: artifactWriteOutputSchema },
  "artifacts.edit": { input: artifactEditInputSchema, output: artifactWriteOutputSchema },
  "artifacts.patch": { input: artifactPatchInputSchema, output: artifactWriteOutputSchema },
  "artifacts.rename": { input: artifactRenameInputSchema, output: artifactSummarySchema },
  "artifacts.restore": { input: artifactRestoreInputSchema, output: artifactWriteOutputSchema },
  "artifacts.pin": { input: artifactPinInputSchema, output: artifactSummarySchema },
  "artifacts.share": { input: artifactShareInputSchema, output: artifactShareOutputSchema },
  "artifacts.delete": { input: artifactIdInputSchema, output: artifactDeleteOutputSchema },
  "artifacts.duplicate": { input: artifactDuplicateInputSchema, output: artifactSummarySchema },
  "artifacts.export": { input: artifactExportInputSchema, output: artifactExportOutputSchema },
  "artifacts.comments.list": { input: artifactIdInputSchema, output: z.array(artifactCommentSchema) },
  "artifacts.comments.add": { input: artifactCommentAddInputSchema, output: artifactCommentSchema },
  "artifacts.comments.resolve": { input: artifactCommentResolveInputSchema, output: artifactCommentSchema },
  "artifacts.comments.delete": { input: artifactCommentDeleteInputSchema, output: artifactCommentDeleteOutputSchema },
  "apps.list": { input: appListInputSchema, output: z.array(appSchema) },
  "apps.create": { input: appCreateInputSchema, output: appSchema },
  "apps.update": { input: appUpdateInputSchema, output: appSchema },
  "apps.refresh": { input: appIdInputSchema, output: appSchema },
  "apps.delete": { input: appIdInputSchema, output: appDeleteOutputSchema },
});

export type BotModeRpcContract = typeof rpcContract;
