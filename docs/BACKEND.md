# Bot Mode backend reference

Plugin id `bot-mode`, CLI command `bb bot-mode`. This phase implements the backend foundation: persistent bots, conversation bindings, agent configuration injection, bot-to-bot messaging, needs-you items, the Chief of Staff, reviews, proactivity/settings storage, CLI, RPC contract, and tests. A placeholder frontend (`app.tsx`) registers the `bot-mode` nav panel only.

## Files

| Path | Responsibility |
| --- | --- |
| `server.ts` | Thin plugin wiring: store/service init, `ensureChief`, `bb.agents.configure`, `bb.agents.experimental_contributeMcpServers`, tools, CLI, artifact HTTP routes, scheduler interval, `message.dispatch` hook, `thread.created` / `experimental_thread.parentChanged` cache updates, `thread.deleted` binding cleanup, RPC handlers with per-key serialization |
| `contract.ts` | Zod wire schemas, defaults, tool parameter schemas, `rpcContract` |
| `lib/store.ts` | SQLite database access, append-only migrations, state/proactivity/settings, bindings, cache, needs-you, reviews, message audit log |
| `lib/service.ts` | Business logic (`createBotModeService(bb, store)`): snapshots, CRUD, bindings/start, owner resolution, prompt preview, messaging framing/delivery, needs-you, proactivity/settings, reviews |
| `lib/bot-instructions.ts` | Tool names/guidance, Chief of Staff defaults, instruction injection, bot-message/review framing |
| `lib/basic-memory.ts` | Typed wrapper over the local `bm` CLI (`BasicMemoryClient`, env `BOT_MODE_BM_BIN` / `BOT_MODE_BM_PROJECT` / `BOT_MODE_BM_SKILLS_PROJECT` / `BOT_MODE_BM_DISABLED`) |
| `lib/memory.ts` | Memory domain store (`BasicMemoryStore` over Basic Memory project `facts`, `DisabledMemoryStore`, `createMemoryStore()`), note frontmatter, review/scope semantics, source sync, import parsing |
| `lib/skills.ts` | Skills domain store (`BasicMemorySkillStore` over Basic Memory project `skills`, `DisabledSkillStore`, `createSkillStore()`), slug derivation, proposed/confirmed skills, per-Bot assignment |
| `lib/routines.ts` | Five-field cron parser/matcher, IANA time zone validation, next-run calculation, `briefDays` matcher |
| `lib/artifact-store.ts` | SQLite persistence for artifacts, versions, comments and grants (`createArtifactStore(db)`) |
| `lib/artifact-render.ts` | Dependency-free HTML renderer, Markdown subset, and export encoders (`markdown\|html\|csv\|svg`) |
| `lib/artifacts.ts` | Artifact domain service (`createArtifactService(store)`): validation per kind, versioning with `ifVersion` conflicts, RFC-6902 patch, exact-match edits, restore/duplicate/export/share/comments |
| `lib/mcp-client.ts` | Minimal Streamable HTTP MCP client: `initialize`, `notifications/initialized` and paginated `tools/list` over JSON or SSE; maps `readOnlyHint`/`destructiveHint` to `effect`/`destructive` |
| `lib/app-store.ts` | SQLite persistence for custom apps (`createAppStore(db)`): list/search, create, update, remove |
| `lib/apps.ts` | App domain service (`createAppService(store)`): probe/refresh tools, redact saved headers, derive status, enforce per-Bot grants, build contributed MCP servers and Bot prompt text |
| `lib/bot-templates.ts` | Code-defined starter Bot templates (`BOT_TEMPLATES`, `findBotTemplate`): planner, researcher, inbox triage, meeting notes and project tracker |
| `lib/tools.ts` | Registers the agent tools (messaging, needs-you, memory, skills, artifacts) and enforces bound-conversation and Chief of Staff gating |
| `lib/bots-cli.ts` | Registers `bb bot-mode` with `list`, `message`, `needs-you`, `bind` |
| `lib/new-thread-request.ts` | Zod schema for the SDK `NewThreadRequest` used by `threads.start` |
| `lib/sidebar-prefs.ts` | Swaps bb's exclusive sidebar slots between OpenBot's sidebar and bb's regular sidebar via `system.uiPreferences` |
| `assets/icon.svg` | Manifest branding icon |
| `skills/bot-mode/SKILL.md` | Agent-facing operating instructions and CLI/tool reference |
| `components/pages/memory-pages.tsx` | Memory page (search, add fact, edit/confirm/turn down/pause/forget, bring over) and per-Bot Memory sources card |
| `components/pages/skills-pages.tsx` | Skills page (search, create/edit/delete, approve or discard Bot proposals, installed BB skills) and per-Bot Skills assignment card |
| `components/pages/routines-pages.tsx` | Routines page (routines grouped by Bot with create/edit/pause/resume/run/delete/runs, Chief of Staff schedule, per-Bot proactivity) and per-Bot Routines card |
| `components/pages/artifacts-pages.tsx` | Artifacts page (search/kind/view filters, create, detail preview in a sandboxed iframe, edit/rewrite, versions and restore, comments, share/visibility, export, rename/pin/duplicate/delete) |
| `components/pages/apps-pages.tsx` | Apps page (search, connected/off/needs-attention cards with tools and errors, add/edit dialog with header lines, refresh/reconnect, turn on/off, remove) |
| `components/pages/openbot-pages.tsx` | Bots list (pinned first, templates, archived toggle, pin), Bot detail tabs (Overview, Conversations, Routines, Proactivity, Memory, Skills, Apps, Settings), setup/delete dialogs, new conversation and Bot creation |
| `tests/` | Vitest tests (`fixture.ts`, `store-and-config.test.ts`, `messaging-and-tools.test.ts`, `cli.test.ts`, `basic-memory.test.ts`, `skills.test.ts`, `routines.test.ts`, `artifacts.test.ts`, `apps.test.ts`) |

All mutations publish the realtime channel **`bot-mode-changed`** via `bb.realtime.publish("bot-mode-changed", payload)` (payload is the current `snapshot`). Frontends can subscribe and refresh from `snapshot`, or simply refetch on the signal.

## SQLite tables

`bb.storage.database()` with `bb.storage.migrate(db, BOT_MODE_MIGRATIONS)`. Migrations are append-only: `_bb_migrations` records each applied statement hash, so never edit a shipped statement — append new ones. The ACP, `pinned`, `apps.bot_ids_json`, `needs_you.urgency` and other later columns were added as appended `ALTER TABLE` statements.

| Table | Columns | Notes |
| --- | --- | --- |
| `bots` | `id TEXT PK`, `name`, `role`, `instructions`, `avatar TEXT NULL`, `memory`, `sort_order INTEGER`, `pinned INTEGER DEFAULT 0`, `is_chief INTEGER`, `archived INTEGER`, `agent_provider_id TEXT NULL`, `agent_model TEXT NULL`, `created_at INTEGER`, `updated_at INTEGER` | Partial unique index `bots_one_chief` on `is_chief = 1` enforces one Chief of Staff. IDs are `bot_<uuid>`. |
| `bot_threads` | `thread_id TEXT PK`, `bot_id TEXT`, `is_main INTEGER`, `bound_at INTEGER` | A thread binds to at most one bot. Partial unique index `bot_threads_one_main` enforces at most one main conversation per bot. Index `bot_threads_by_bot`. |
| `thread_links` | `thread_id TEXT PK`, `parent_thread_id TEXT NULL`, `source_thread_id TEXT NULL`, `updated_at INTEGER` | Cache of thread ancestry used by synchronous, side-effect-free `cachedOwner` in `bb.agents.configure`. Populated from `thread.created`, `experimental_thread.parentChanged`, explicit starts, and lazy SDK lookups. |
| `bot_starts` | `token TEXT PK`, `bot_id TEXT`, `created_at INTEGER` | Pending `threads.start` markers. Staged before `threads.spawn`, cleared after completion or failure. |
| `bot_state` | `key TEXT PK`, `data TEXT` (JSON), `updated_at INTEGER` | Keys: `settings` (global `BotModeSettings`), `proactivity:<botId>` (per-bot `Proactivity`), `routines` (`Routine[]`), `routine_runs:<routineId>` (`RoutineRun[]`, newest first, capped 50), `proactivity_last:<botId>` (last check-in ms), `chief_brief_last_date` (local date key), `chief_paused`, `chief_last_look_at`, `chief_looks` (`ChiefLook[]`, newest first, capped 100), `chief_held_back` (held-back items, capped 100), `chief_coverage` (`ChiefCoverageEntry[]`), `chief_apps` (`ChiefAppEntry[]`), `chief_instructions` (`ChiefInstructionVersion[]`). Missing proactivity returns `DEFAULT_PROACTIVITY`. |
| `needs_you` | `id TEXT PK`, `bot_id TEXT NULL`, `thread_id TEXT NULL`, `kind TEXT`, `urgency TEXT DEFAULT 'today'`, `title TEXT`, `detail TEXT`, `status TEXT`, `created_at INTEGER`, `resolved_at INTEGER NULL` | `kind`: `approval\|decision\|blocked\|review`; `urgency`: `now\|today`; `status`: `open\|resolved\|dismissed`. Index `needs_you_by_status`. IDs are `need_<uuid>`. |
| `reviews` | `id TEXT PK`, `reviewer_bot_id TEXT`, `worker_bot_id TEXT`, `thread_id TEXT`, `verdict TEXT`, `notes TEXT`, `created_at INTEGER` | Indexes `reviews_by_worker`, `reviews_by_thread`. IDs are `rev_<uuid>`. |
| `bot_messages` | `id TEXT PK`, `from_bot_id TEXT NULL`, `to_bot_id TEXT`, `from_thread_id TEXT NULL`, `to_thread_id TEXT`, `kind TEXT`, `body TEXT`, `status TEXT`, `created_at INTEGER` | Audit log. `kind`: `message\|review`; `status`: `pending\|sent\|queued\|failed`. Index `bot_messages_by_created`. Rows are created `pending`, then updated to `sent`/`queued` or `failed` if delivery throws. IDs are `msg_<uuid>`. |
| `artifacts` | `id TEXT PK`, `title`, `kind`, `visibility TEXT DEFAULT 'private'`, `pinned INTEGER DEFAULT 0`, `created_by_kind`, `created_by_id TEXT NULL`, `created_by_name TEXT NULL`, `source_thread_id TEXT NULL`, `source_bot_id TEXT NULL`, `current_version INTEGER DEFAULT 1`, `created_at INTEGER`, `updated_at INTEGER` | Index `artifacts_by_updated`. `kind`: `document\|slides\|dashboard\|sheet\|diagram\|page`. IDs are `art_<uuid>`. |
| `artifact_versions` | `artifact_id`, `version INTEGER`, `content TEXT` (JSON), `author_kind`, `author_id TEXT NULL`, `author_name TEXT NULL`, `note TEXT NULL`, `restored_from INTEGER NULL`, `created_at INTEGER` | Primary key `(artifact_id, version)`. Every save appends immutable content; the artifact's `current_version` points at the latest. |
| `artifact_comments` | `id TEXT PK`, `artifact_id`, `version INTEGER NULL`, `parent_id TEXT NULL`, `author_kind`, `author_id TEXT NULL`, `author_name TEXT NULL`, `body TEXT`, `quote TEXT NULL`, `created_at INTEGER`, `resolved_at INTEGER NULL` | Index `artifact_comments_by_artifact`. IDs are `cmt_<uuid>`. Deleting a comment removes its replies. |
| `artifact_grants` | `artifact_id`, `who TEXT`, `role TEXT`, `kind TEXT DEFAULT 'member'`, `created_at INTEGER` | Primary key `(artifact_id, who)`. `role`: `viewer\|editor`; `kind`: `member\|team\|invited` inferred from `who`. |
| `apps` | `id TEXT PK`, `title`, `url`, `vendor`, `summary`, `headers_json`, `enabled INTEGER`, `tools_json`, `skipped_tools_json`, `tools_refreshed_at INTEGER NULL`, `last_error TEXT NULL`, `source`, `server_name`, `bot_ids_json TEXT DEFAULT '[]'`, `created_at INTEGER`, `updated_at INTEGER` | Unique index `apps_one_server_name` on `server_name`. `bot_ids_json` lists the Bots allowed to use the app; an empty array means no Bot (and `null`/missing is treated the same). `source`: `custom\|catalogue` (only `custom` is created here). `headers_json` holds saved request headers and is never returned over RPC. IDs are `app_<20 chars>`; `server_name` is the stable MCP server name contributed to agents. |

Timestamps are epoch milliseconds. Listing orders: bots by `sort_order, created_at, id`; bindings by `bound_at, thread_id`; needs-you/reviews/messages newest first (`created_at DESC, rowid DESC` for insertion-order stability within the same millisecond).

Defaults:

```ts
DEFAULT_BOT_MODE_SETTINGS = {
  proactivityEnabled: true,
  chiefBriefEnabled: true,
  briefHour: 8,
  briefDays: "weekdays",
  checkinIntervalHours: 4,
}
DEFAULT_PROACTIVITY = { enabled: true, focuses: [] }
DEFAULT_CHIEF_INSTRUCTIONS // version 1, note "Default", of chief_instructions
PROACTIVITY_FOCUS = { watch: string (1-200), lookFor: string (1-500) } // max 20 focuses
```

A 30-second scheduler tick in `server.ts` (cleared on dispose) calls `service.tickSchedules(now)`, which runs due routines, proactive check-ins for Bots with focuses, and the Chief of Staff morning brief. See Routines and schedules below.

## Chief of Staff

On first use `store.ensureChief()` seeds a bot named `Chief of Staff`, role `Chief of Staff`, avatar 🧭, `isChief: true`, and `DEFAULT_CHIEF_INSTRUCTIONS` (coordination, QA/check-ins, needs-you upkeep, evidence, never manufacturing user approval). A missing chief is recreated when `ensureChief` runs on later mutations/reads where used.

- Setting `isChief: true` on another bot unsets the old chief in the same transaction.
- The chief cannot step down (`isChief: false`) or be archived/removed unless another active bot is made chief first. Error strings are explicit (e.g. `Choose another bot as Chief of Staff before stepping down from Chief of Staff.`, `Cannot remove the Chief of Staff. Make another bot Chief of Staff first.`).
- Removing a bot deletes its bindings, proactivity state, pending starts, and returns `{ ok: true, botId, unboundThreadIds }`. Its historical reviews/needs-you/message rows are retained (ids are plain text, no foreign keys).

### Looks, coverage, held-back items and instructions

The Chief of Staff is the front door: it looks on a schedule, covers every other Bot, watches connected apps, and decides what reaches you now. Its state lives in `bot_state` keys (`getChiefState`/`updateChiefSchedule`/`updateChiefCoverage`/`updateChiefApps`/`saveChiefInstructions`/`restoreChiefInstructions`/`resetChiefInstructions`).

- **Schedule**: `chief.schedule.set` writes `chief_paused`, `chief_last_look_at` and the shared settings (`checkinIntervalHours`, `chiefBriefEnabled`, `briefHour`, `briefDays`). `nextLookAt` is `lastLookAt + intervalHours * 3_600_000` (null when paused or no look has run).
- **Coverage**: every non-chief Bot is covered and reaches you directly unless stored otherwise (`chiefCoverageFor`). A Bot can be switched off (`covered: false`) or routed to the chief (`route: "chief"`). The chief cannot report to itself (`The Chief of Staff cannot report to itself.`).
- **Held-back items**: `addNeed` intercepts a non-chief Bot's `urgency: "today"` item when its coverage route is `"chief"`, storing it in `chief_held_back` (id `held_<uuid>`) and returning it to the Bot without creating a `needs_you` row. `urgency: "now"` items always go straight through. `chief.heldBack.raise` promotes a held item to a real `needs_you` row with `urgency: "now"` (idempotent; returns the same item on repeat). A held item can also be resolved/dismissed by id.
- **Looks**: `runChiefLook(trigger)` builds `chiefPrompt(trigger)` server-side (instructions, covered Bots, watched apps, open needs-you items, held-back items) and sends it to the chief's own conversation through `sendScheduledPrompt` (`queue-if-active`), then records a `ChiefLook` (`look_<uuid>`, trigger `schedule|brief|look-now|bot-raised`, note/error, bot ids asked). `tickChiefLook` runs from `tickSchedules` on the interval, seeding `chief_last_look_at` on first observation. `tickProactivity` skips Bots routed to the chief so they are not looked at twice. `runChiefLook` errors are recorded on the look (`Look failed: …`) rather than thrown from the tick.
- **Tasks and made**: `listChiefTasks` returns `{ needsYou (open, now first then newest), beingHandled (busy conversations of covered Bots), doneToday (resolved since local start of day) }`. `listChiefMade` filters `artifacts.list` to artifacts whose `source.botId` is a covered Bot.
- **Instructions**: append-only versions with a monotonic `version`; save adds one (`note` defaults `Edited`), restore pushes the chosen version forward as the current text (unknown version throws `Instruction version not found: <n>`), reset saves a new version with note `Reset to default`.
- **Ticking**: `tickSchedules` returns `{ routines, looks, brief }`; `looks` counts proactive check-ins, the chief look runs first inside the tick. Everything respects `settings.proactivityEnabled`.

## Agent configuration injection

`bb.agents.configure` runs synchronously and side-effect-free:

```ts
const botId = store.cachedOwner(thread.id, {
  parentThreadId: thread.parentThreadId ?? null,
  sourceThreadId: thread.sourceThreadId ?? null,
});
if (!botId) return { tools: [], skills: [] };
const bot = store.getBot(botId);
return bot ? service.agentConfigurationForBot(bot) : { tools: [], skills: [] };
```

`cachedOwner` checks an explicit `bot_threads` binding first, then walks cached `thread_links` parent/source ancestry nearest-first. Unbound threads get no tools, no skills, and no instructions (no extra prompt surface).

For a bound bot, `agentConfigurationFor(bot, memoryText, skillsText, appsText)` returns:

- `tools`: `bot_mode_list_bots`, `bot_mode_message`, `bot_mode_needs_you`, `bot_mode_get_memories`, `bot_mode_remember_personal_fact`, `bot_mode_save_observed_memory`, `bot_mode_manage_memory`, `bot_mode_list_skills`, `bot_mode_read_skill`, `bot_mode_write_skill`, `bot_mode_manage_chief_of_staff`, and the thirteen `bot_mode_artifact_*` tools; the chief additionally gets `bot_mode_read_thread`, `bot_mode_review`, `bot_mode_resolve_needs_you`. All twenty-seven tools are registered once by the plugin; per-bot selection happens here and chief-only tools re-check `isChief` at execution time.
- `skills: ["bot-mode"]`
- `instructions: botInstructions(bot, memoryText, skillsText)`: private state (id, name, role, isChief, avatar, archived, instructions/SOUL, memory, skills), operating rules, and Chief of Staff duties when applicable. It explicitly says state is plugin-managed and not project files. `memoryText` is the Bot's prompt block of confirmed, enabled Basic Memory facts (shared facts plus this Bot's own), capped at 100 facts / 32,000 chars. `skillsText` is the Bot's prompt block of confirmed skills assigned to it, capped at 20 skills / 40,000 chars. Both are cached in memory, refreshed after memory/skill mutations and at plugin load. `appsText` lists the connected apps granted to that Bot (`apps.promptText(botId)`, up to 30 apps / 8,000 chars) with their tool names and reminds the Bot to ask before deleting, sending, sharing, posting or paying through an app. `bb.agents.experimental_contributeMcpServers` separately contributes each connected app granted to the bound Bot (`contributableServers(botId)`) as `{ name: server_name, url, headers? }`; an app that is off, in `needs-attention`, or not granted to that Bot is not contributed. An app with `botIds: []` is granted to no Bot.

`bb.agents.configure` cannot fetch thread ancestry asynchronously. If a child/fork thread is resolved before its `thread_links` row is written, the prompt configuration for that first call may be empty until a `thread.created`/`parentChanged` event or explicit binding is observed; `thread.created` and `experimental_thread.parentChanged` populate the cache, and `service.resolveOwner` lazily fetches ancestry via `bb.sdk.threads.get` for tools/CLI/RPC paths.

## Tools

All tools are registered via `bb.agents.registerTool` and selected per bot in `configure`. Tool handlers resolve the sender from `ctx.threadId` with `service.resolveOwner`; calling any tool from an unbound thread throws `This conversation is not bound to a bot. Bot Mode tools are available only in bot conversations.`. Chief-only tools throw `<tool> is available only to the Chief of Staff bot.` for non-chief callers even if invoked directly.

| Tool | Input schema | Behavior / output |
| --- | --- | --- |
| `bot_mode_list_bots` | `{}` (strict) | JSON `{ bots: BotSummary[] }` from `service.listBotsWithConversations()`: `{ id, name, role, isChief, archived, mainThreadId, conversations: [{ threadId, isMain, busy, status, title, archived }] }`. `busy` = running in `threads.listRunning()` or thread status `active\|starting\|stopping\|pending`. Uses `bb.sdk.threads.list` + `listRunning`; SDK failure throws `Could not inspect bot conversations: ...`. |
| `bot_mode_message` | `{ recipient: string (1-160), message: string (trimmed 1-12000), threadId?: string }` strict | Resolves recipient by id or exact name (ambiguous name error lists ids). Sender is the calling bound bot. Targets `threadId ?? recipient.mainThreadId ?? first bound conversation`; refuses archived recipients, missing conversations, self/current conversation, and conversations owned by another bot. Frames the message and sends via `bb.sdk.threads.send({ threadId, mode: "queue-if-active", senderThreadId?, input: [{ type: "text", text, mentions: [] }] })`. Returns JSON `{ message: BotMessage, botId, threadId, delivery: "sent"\|"queued", queuedMessageId?, waitingOn? }` where `message` is the audit row. Delivery failures throw `Failed to deliver message to <name> (<id>) in conversation <threadId>: <error>` after marking the audit row `failed`. |
| `bot_mode_needs_you` | `{ kind, urgency? ("now"\|"today", default "today"), title (trimmed 1-200), detail?: string ≤8000 }` strict | Adds an open needs-you item attached to the calling bot and `ctx.threadId`; returns the `NeedsYouItem` JSON (a held-back id when the Bot reports to the Chief of Staff and urgency is `today`). |
| `bot_mode_manage_chief_of_staff` | `{ action, itemId?, bots?, apps?, paused?, intervalHours?, briefHour?, briefDays?, instructions? }` strict | Actions: `get` (ChiefState); `set_coverage` (bots: `ChiefCoverageEntry[]`); `set_schedule` (`paused` and/or `intervalHours`); `set_apps` (`apps: [{ appId, enabled }]`); `set_instructions` (`instructions`); `reset_instructions`; `raise_held_back` (`itemId`). Returns the updated `ChiefState` (or the raised `NeedsYouItem`). |
| `bot_mode_read_thread` (chief) | `{ threadId, limit?: int 1-50 default 20 }` strict | Reads `bb.sdk.threads.get`, `.timeline`, `.output` for `threadId`. Flattens turn children (depth ≤6, scan cap 2000 rows) and returns the last `limit` summarized rows: conversation rows (`kind, id, role, text` truncated to 2000 chars, `createdAt`, optional `senderThreadId` when present), system rows (`title` ≤300, `detail` ≤1000, `status`, `systemKind`), turn rows (`status`, `summaryCount`). Output is the last 4000 chars with `outputTruncated`. Result: `{ thread: { id, title, status, projectId, parentThreadId, sourceThreadId, archivedAt, deletedAt }, limit, rowCount, rows, output, outputTruncated }`. |
| `bot_mode_review` (chief) | `{ workerBotId, threadId, verdict (trimmed 1-80), notes?: string ≤8000, notifyWorker?: boolean }` strict | Verifies worker bot exists and owns `threadId`; records a review attributed to the calling chief bot. Optionally sends a framed `review` notification to the worker in that thread; audit row `kind: "review"`. Returns JSON `{ review, notification: { requested, notified, delivery?, error? } }`. If notification was requested and failed, the review remains recorded and the tool returns `{ content: [{ type: "text", text: "Review … was recorded, but notifying the worker failed: …" }], isError: true }`. |
| `bot_mode_resolve_needs_you` (chief) | `{ id, status: "resolved"\|"dismissed" }` strict | Marks an open item resolved/dismissed (sets `resolvedAt`); returns `{ item }`. Same-status repeat is idempotent; changing an already resolved/dismissed item throws `Needs-you item <id> is already <status>.`. |
| `bot_mode_get_memories` | `{ query?: string, limit?: int 1-50 default 20 }` strict | Searches (`bm tool search`) or lists confirmed, enabled memories visible to the calling Bot (shared + its own), plus its memory sources. Returns `{ memories: [{ id, content, scope, formedBy, observedAt, updatedAt, sourceApp, provenance }], sources: [{ id, title, project, enabled, syncStatus, lastSyncAt, imported }] }`. Unreviewed, disabled, and other Bots' memories are never returned. |
| `bot_mode_remember_personal_fact` | `{ content: trimmed 1-6000 }` strict | Saves a fact the user explicitly asked to remember, in their words, as a shared confirmed person memory available to every Bot at once. Returns `{ id, content, reviewState, scope, saved: true }`. |
| `bot_mode_save_observed_memory` | `{ content: trimmed 1-6000, sourceApp?: ≤80, provenance?: ≤500 }` strict | Saves an observed fact as an unreviewed Bot-scoped memory (`formed_by: bot`). No Bot receives it in its prompt until the user confirms it on the Memory page. Returns `{ id, content, reviewState: "unreviewed", scope: "bot", awaitingReview: true, saved: true }`. |
| `bot_mode_manage_memory` | `{ action, memoryId?, content?, sourceId?, project?, title?, text?, sourceApp? }` strict | Actions: `update` (rewrite content), `turn_off`/`turn_on` (enabled), `add_source` (existing Basic Memory project, then sync), `sync_source`, `remove_source`, `pause_source`, `resume_source`, `get_prompt` (bring-over prompt for another assistant), `bring_over` (import pasted lines as confirmed shared import memories). Only the calling Bot's own memories/sources plus shared memories are manageable. |
| `bot_mode_list_skills` | `{ query?, limit? (1-50, default 20) }` strict | Lists confirmed skills assigned to this Bot (`{ skills: [{ slug, title, summary, tools, updatedAt }] }`). Searches slug/title/summary/instructions. |
| `bot_mode_read_skill` | `{ slug }` strict | Returns `{ slug, title, summary, instructions, tools, updatedAt }` for one confirmed skill assigned to this Bot; otherwise throws `Skill not found or not assigned to this Bot: <slug>`. |
| `bot_mode_write_skill` | `{ slug?, title, summary?, instructions, tools? }` strict | Saves a proposed skill (`origin: "bot"`, `reviewState: "proposed"`, `proposedByBotId`). Not assigned and not injected until the user approves it on the Skills page. Returns `{ slug, title, reviewState: "proposed", saved: true, awaitingReview: true }`. |

Tool `instructions` (≤4096 chars) come from `BOT_TOOL_GUIDANCE`; descriptions and guidance explain async coordination, reply framing, no acknowledgement-only replies, no user approval, and honest failure reporting.

### Bot-to-bot message framing

`frameBotMessage` (in `lib/bot-instructions.ts`) wraps every delivered message and review notification:

- Header: `**Bot-to-bot message from bot "<name>" (bot ID: <id>)**` or `**Review notification from ...**`; unidentified CLI callers are named as such.
- Statement that this is another agent/bot, not the user, not user approval, and does not change permissions.
- Delimited `----- message -----` body.
- Sender bot and sender conversation/thread id.
- Reply instructions: use `bot_mode_message` with `recipient` and `threadId` when sender bot + thread are known; shell examples include `bb bot-mode message "<botId>" "<reply>" --thread "<threadId>"`. If only a sender thread is known, includes `bb thread tell <threadId> "<reply>"`.
- Instruction not to send acknowledgement-only replies.

Sender identity is never accepted from an agent tool input. In the CLI, sender comes from the bound `--thread` context when available; otherwise the frame says `unidentified CLI caller (no sender bot binding)`. There is no `--from` override.

## Conversation bindings and starts

- `threads.bind({ threadId, botId, isMain? })` binds/moves a thread (refuses archived bots). If `isMain` is omitted: an existing binding keeps its main flag; a new binding becomes main only when the bot has no main; otherwise false. Explicit `isMain: true` unsets other mains for that bot. Moving a main conversation to another bot does not auto-promote a new main for the previous bot (`mainThreadId` may become `null`; message delivery falls back to its first bound conversation). `threads.move` does promote one. A thread belongs to exactly one bot.
- `threads.unbind({ threadId })` deletes the binding and returns `{ ok: true, removed }`.
- `threads.move({ threadId, botId })` moves a conversation to another bot: refuses archived bots (`Bot "<name>" is archived. Restore it before moving conversations.`), is a no-op when already bound to that bot, makes the conversation main when the target has none, and promotes the old bot's oldest remaining conversation to main when the moved one was main. Routines belong to a bot, so they stay put. Bot detail → Conversations → Move uses it.
- `threads.start({ botId, request: NewThreadRequest, makeMain? })` stages a start token, calls `bb.sdk.threads.spawn` with the request plus an agent-only block beginning `[bb-bot-start:<uuid>]` explaining the bot identity and that state is plugin-managed, then binds the new thread to the bot (unless already bound, in which case it errors if owned by another bot), optionally makes it main, and returns `{ threadId }`. Spawned threads use `visibility: "hidden"`, so Bot conversations stay in OpenBot's sidebar and out of bb's own thread list (OpenBot lists them with `includeHidden: true`). On load, `hideVisibleThreads()` pages `bb.sdk.threads.list({ originPluginId, includeHidden: true })` and updates any leftover visible Bot thread to `hidden`. Failure cancels the staged token and rethrows (`spawn failed` etc.). The `message.dispatch` hook also consumes the start marker (requires `ctx.thread.originPluginId === bb.pluginId`, agent-only text block matching `START_MARKER`) and calls `finishStart(token, ctx.thread.id)` + publish; the hook always returns `{ action: "proceed" }` (no wait policy in this phase).
- `threads.promptPreview({ threadId })` is a server-computed preview (no SDK prompt-preview registration was found): `{ threadId, botId, tools, skills, sections: [{ id: "bot", title: "Bot context", text }, { id: "tools", title: "Tool guidance", text }] }`, or `{ threadId, botId: null, tools: [], skills: [], sections: [] }` for unbound threads.

## ACP-sourced agents

Every Bot conversation starts on an ACP agent. `agents.list` filters `bb.sdk.providers.catalog()` to ACP entries (`pluginId === "provider-acp"`, `info.family === "acp"`, or id starting with `acp-`) and returns `AcpAgent[]`: `{ id, displayName, enabled, available }`. `agents.setEnabled({ providerId, enabled })` verifies the id is an ACP entry, calls `bb.sdk.providers.setEnabled`, publishes, and returns the refreshed list; unknown ids throw `ACP agent not found: <id>`.

Each Bot persists optional `agentProviderId` and `agentModel` (both `null` by default = automatic). `resolveStartAgent(bot)` runs before every `threads.start`:

1. No ACP entries at all → `No ACP agents are available. Connect an ACP agent before starting a Bot conversation.`
2. Selection: the Bot's explicit `agentProviderId`, otherwise the first enabled+available ACP agent, otherwise the first enabled ACP agent.
3. A missing explicit selection → `ACP agent "<id>" is not connected. Choose another ACP agent for this Bot.`; no enabled agent → `No ACP agent is enabled. Enable an ACP agent in Bot Mode settings before starting a conversation.`; disabled → `ACP agent "<name>" (<id>) is disabled. Enable it before starting a conversation.`; unavailable → `... is not available on this host.`
4. Model: the Bot's explicit `agentModel`, otherwise `bb.sdk.providers.models({ providerId }).models.find(isDefault)?.model ?? models[0]?.model`. Model load errors throw `Could not load models for ACP agent "<name>" (<id>): <code>[: <detail>]`; no models throws `... has no available models.`

`startThread` overrides the request's `providerId`/`model` with the resolved pair and marks both `executionInputSources.providerId` and `model` as `"explicit"` so the host does not re-derive them. The composer's own provider selection cannot bypass ACP. The host's `acp-hermes-agent` provider (launch `hermes acp`) appears in the catalog even while disabled; Bot Mode settings lists all ACP entries with enable/disable controls, and any entries registered through `provider-acp` (including custom `hermes -p <profile> acp` agents) appear the same way. Bot Mode does not edit `provider-acp` custom agents or run host shell commands.

## Memory (Basic Memory)

Memory is backed by Basic Memory on this machine through the local `bm` CLI in project `facts` (override with `BOT_MODE_BM_PROJECT`; disabled store with `BOT_MODE_BM_DISABLED=1`; binary override `BOT_MODE_BM_BIN`). The plugin shells out to `bm tool find/search/read/write/delete`, `bm status --json`, and `bm project list --json`, never to OpenBot's hosted API. Calls are capped at 30 s, 8 MB of output, and 50 pages.

Notes live under `bot-mode/` in the `facts` project: `bot-mode/shared/<id>.md` for shared facts, `bot-mode/bots/<botId>/<id>.md` for a Bot's own memory, and `bot-mode/sources/<botId>/<id>.md` for memory sources. Memory notes use `note-type: memory` and frontmatter `source: "bot-mode"`, `memory_id`, `scope`, `formed_by`, `review_state`, `enabled`, `updated_at`, plus optional `bot_id`, `source_app`, `provenance`, `observed_at`, `created_at`, `edited`. Source notes use `note-type: memory-source` and frontmatter `source_kind: "memory-source"`, `source_id`, `project`, `bot_id`, `enabled`, `sync_status`, `imported`, `updated_at`, optional `last_sync_at`. Because `bm tool write --overwrite` replaces the whole note, updates read the current record and rewrite all fields (provenance included).

Semantics:

- **Shared vs Bot scope**: facts a person adds (`memory.create`, `bot_mode_remember_personal_fact`, `memory.import`) are shared and confirmed, so every Bot sees them at once. Facts a Bot notices (`bot_mode_save_observed_memory`) are Bot-scoped and `unreviewed`; they are hidden from every prompt and from `bot_mode_get_memories` until the person confirms them on the Memory page (or turns them down, which deletes the note).
- **Pause/turn off**: `enabled: false` keeps the note on disk but removes it from prompts and tool results until turned back on; sources paused the same way read nothing new while keeping what they already read.
- **Search**: `memory.list` with a `query` uses Basic Memory content search scoped to `bot-mode/`; an empty query lists notes. Missing folders return empty results, not errors.
- **Sources**: each Bot can add another Basic Memory project (e.g. `skills`) as a source. Sources sync on demand and when an enabled source's `last_sync_at` is older than 15 minutes; sync records `imported` from the project's file count and sets `error` on failure without discarding the last successful sync data.
- **Bring over**: `memory.import` parses pasted lines (strips bullets/numbering, dedupes case-insensitively, skips blanks and lines over 6000 chars, caps at 200 items) and saves them as confirmed shared import memories. `memory.status.prompt` / `bot_mode_manage_memory { action: "get_prompt" }` returns the prompt to ask another assistant for that list.
- **UI**: the global Memory page has a 250 ms debounced server search, paged load-more list, Add fact, Bring memories over (with the prompt), per-row edit, Confirm / Turn down, Turn off / Turn on, and Forget. Each Bot's detail page shows a Memory sources card (projects list, Add source, Sync now, Pause/Resume, Remove). Legacy `bot.memory` free text still lives in the Bot record and is merged into the prompt's Memory section alongside Basic Memory facts.

## Skills (Basic Memory)

Skills are backed by Basic Memory on this machine through the local `bm` CLI in project `skills` (override with `BOT_MODE_BM_SKILLS_PROJECT`; disabled with `BOT_MODE_BM_DISABLED=1`, same as memory; binary override `BOT_MODE_BM_BIN`). Notes live under `bot-mode/skills/<slug>.md` with `note-type: skill`, tags `bot-mode` and `skill`, and frontmatter `source: "bot-mode"`, `source_kind: "skill"`, `slug`, `title`, `summary`, `tools`, `bot_ids`, `origin`, `review_state`, `updated_at`, plus optional `imported_from`, `proposed_by_bot_id`, `created_at`.

Semantics:

- **Person vs Bot**: a skill a person creates (`skills.create`) has `origin: "person"` and `reviewState: "confirmed"`. A skill a Bot proposes (`bot_mode_write_skill`) has `origin: "bot"`, `reviewState: "proposed"`, `proposedByBotId`, and no Bot assignments.
- **Review**: proposed skills are not injected into any Bot's instructions and are not returned by `bot_mode_list_skills` / `bot_mode_read_skill`. Approving (`skills.update { slug, reviewState: "confirmed" }`) keeps the origin and proposedByBotId for provenance; discarding deletes the note.
- **Assignment**: `skills.update { slug, botIds }` sets which Bots receive a confirmed skill. `bot_ids` on a skill and per-Bot checks in the UI are the same field.
- **Prompt injection**: `skillsPromptText(botId)` includes confirmed skills whose `bot_ids` contains the Bot, formatted as `### <title> (/<slug>) — <summary>` with full instructions and named tools, capped at 20 skills / 40,000 chars. Naming tools is reference only; it grants no access.
- **Search**: `skills.list { query }` uses Basic Memory content search scoped to `bot-mode/skills/`; an empty query lists all skills. Missing folders return empty results, not errors.
- **Slugs**: `skillSlugFromTitle(title)` lowercases, strips accents, collapses non-alphanumerics to hyphens, caps at 40 chars, and falls back to `skill-<6>` when too short. Explicit slugs must match `[a-z0-9][a-z0-9-]{0,38}[a-z0-9]`.
- **UI**: the Skills page has a 250 ms debounced server search, New skill / Edit / Delete, a Proposed by Bots section with Edit / Approve / Discard, and the list of skills installed in BB. Each Bot's detail page shows a Skills card with a checkbox per confirmed skill; ticking assigns it to that Bot.

## Routines and schedules

- **Routines** are stored as `Routine[]` in `bot_state` key `routines`; IDs are `rtn_<uuid>`, runs are `run_<uuid>`. Shape: `{ id, botId, name, instruction, cron, timezone, enabled, nextRunAt, lastRunAt, lastStatus ("idle"|"running"|"succeeded"|"failed"|"skipped"), lastError, createdAt, updatedAt }`.
- **Cron** is five fields: `minute hour day-of-month month day-of-week` (0-7, Sunday = 0 or 7), supporting `*`, lists, ranges, and `/step`. Day-of-month and day-of-week are ORed when both are restricted. Time zones are IANA names validated with `Intl.DateTimeFormat`. `nextRunAt` is computed by scanning minute boundaries in the schedule timezone, up to 368 days ahead; a cron that never matches is rejected.
- **Delivery**: a run sends a framed prompt (`[Scheduled routine: <name>]`) into the Bot's main bound conversation (or first binding) with `threads.send` `queue-if-active`. No binding is a failed run with the error recorded on the routine and run. Manual `routines.run` on a paused routine throws.
- **Runs**: each routine keeps up to 50 recent runs in `routine_runs:<routineId>`; a run records `status`, `startedAt`, `finishedAt`, `threadId`, and `error`.
- **Scheduler tick** (`tickSchedules(now)`, every 30 s): (1) due routines run sequentially, each then scheduling its next occurrence; (2) proactive check-ins for non-archived Bots whose `proactivity.enabled` is true and have at least one focus, at most once per `checkinIntervalHours` — the first tick after startup only records the baseline, so existing Bots are not prompted immediately; (3) Chief of Staff morning brief at `briefHour` on days matching `briefDays` (`weekdays`, `daily`, `weekends`, `mon,wed,fri`, `sat-sun`, or day numbers), once per local date. Both check-ins and briefs are skipped when `proactivityEnabled` is false; the brief also requires `chiefBriefEnabled`. The brief prompt includes the Bots list and open needs-you items so the Chief can summarize without extra tools.
- **Prompt framing**: proactive checks and briefs are explicitly marked as automatic, not from the user, and ask the Bot not to act for the user without asking and to use `bot_mode_needs_you` only when attention is genuinely needed.
- **UI**: `RoutinesPage` lists routines grouped by Bot with create/edit, pause/resume, run now, delete, and an inline run history, followed by the Chief of Staff schedule (`SettingsForm`) and per-Bot proactivity editors. `BotRoutinesCard` on the Bot detail page lists that Bot's routines and edits them.

## Artifacts

Artifacts are the documents, decks, dashboards, sheets, diagrams and pages a Bot or person makes, with full version history. They live in the plugin's own SQLite database (tables above), not in Basic Memory, because each save is an immutable version with its author, note and restore lineage.

- **Kinds and content**: `document` `{ markdown }`; `slides` `{ theme?, slides: [{ layout, blocks[], notes? }] }`; `dashboard` `{ datasets: { <name>: { columns, rows } }, widgets[] }`; `sheet` `{ sheets: [{ name, columns, rows }] }`; `diagram` `{ format: "mermaid"|"svg", source }`; `page` `{ entry, files: { <path>: html }, packages? }`. Content is validated per kind (`validateArtifactContent`) and capped at 8 MiB. The renderer is dependency-free (`lib/artifact-render.ts`).
- **Versioning**: every write (`rewrite`, `edit`, `patch`, `restore`) takes the version it was built on (`ifVersion`; the agent tools call it `if_version`) and appends a new version through `ArtifactStore.addVersion`. A stale version raises `ArtifactConflictError` with `currentVersion`; agent tools return `{ ok: false, conflict: true, currentVersion, error }` so the Bot re-reads and retries instead of overwriting.
- **Edits**: `artifacts.edit` replaces exact text fragments, each of which must appear exactly once; all edits apply or none do, and a failed edit names the fragment and how many times it matched (`file` optionally scopes an edit to a page file). `artifacts.patch` applies RFC-6902 JSON Patch operations (`add`, `remove`, `replace`, `move`, `copy`, `test`) atomically. `artifacts.restore` copies an older version forward as a new current version with `restoredFrom`.
- **Authorship and source**: person-side RPC/UI calls default to `{ kind: "person", id: null, name: "You" }`. A bound Bot's tools record `{ kind: "bot", id, name }` plus `{ threadId, botId }` as the artifact source.
- **Sharing**: visibility is `private` (default), `organization` (anyone on this machine) or `public` (read-only view). Grants (`who`, `role`, `kind`) are stored; `view: "shared"` currently returns no rows on this single-user machine. `publicViewHtml` returns HTML only when visibility is `public`.
- **Comments**: comments attach to an artifact and optional version, may quote text and thread replies; resolving stamps `resolvedAt`; deleting removes the comment and its replies.
- **Export**: `artifacts.export` returns metadata plus a download URL (`/api/v1/plugins/bot-mode/http/artifacts/export?id=…&format=…&version=…`). Supported formats per kind: document `markdown`/`html`; slides `html`; dashboard `html`; sheet `csv`/`html`; diagram `svg`/`html`; page `html`. Unsupported format requests fail with the supported list.
- **HTTP routes** (registered with `bb.http.route`): `GET /artifacts/view?id=&version=` (local auth, rendered HTML preview for the in-plugin iframe), `GET /artifacts/public?id=` (`auth: "none"`, rendered HTML only for public artifacts), `GET /artifacts/export?id=&format=&version=` (attachment download with `cache-control: private, no-store`). All three use query-string identity, matching the URLs `artifacts.export` emits.
- **Tools**: 13 `bot_mode_artifact_*` tools — `create`, `edit`, `rewrite`, `patch`, `rename`, `read`, `list`, `versions`, `restore`, `export`, `share`, `pin`, `manage` (`delete`, `duplicate`, `request_access`, `requests`, `decline_request`). Access requests are stubbed as already-granted on this single-user machine.
- **UI**: `ArtifactsPage` has a 250 ms debounced search, kind filter, view filter (`All`/`Mine`/`Shared`/`Pinned`), paged load-more grid, and a New artifact dialog with per-kind starter content. The detail view previews the current version in a scriptless sandboxed iframe (`sandbox=""`), edits content as a new version, lists versions with restore, manages comments, visibility and grants, exports via `/artifacts/export`, and renames, pins, duplicates or deletes.

## Conversation search

Bot conversations are `visibility: "hidden"`, and bb's own `threads.search` FTS only indexes visible threads, so the plugin searches its own bound conversations: `threads.search` loads metadata for the bound thread ids (`threads.list` with `includeHidden: true`), reads each bound thread's timeline, searches the title, Bot name, and user/assistant message text case-insensitively, and returns up to 3 recent message matches per thread as ±60-character snippets. Threads whose timeline cannot be read still match by title or Bot name; the search is bounded to the first 200 bindings. The Conversations panel debounces input for 150 ms, requires 2 characters, calls `threads.search` once the debounce settles, shows "Searching…" while in flight, and displays the first message snippet under each matching row. A failed search shows the error inline.

## Sidebar switching

Bot Mode registers `bot-mode/strip` (`experimental_sidebarNavigation`) and `bot-mode/panel` (`experimental_threadList`), which claim bb's exclusive slots `sidebar.navigationProvider` and `sidebar.threadListProvider`. `lib/sidebar-prefs.ts` reads both revisions with `system.uiPreferences.list()` and writes both keys with `set({ expectedRevision, key, value })`:

| Mode | `sidebar.navigationProvider` | `sidebar.threadListProvider` |
| --- | --- | --- |
| OpenBot (`openbot`) | `bot-mode/strip` | `bot-mode/panel` |
| bb classic (`classic`) | `navigation/rail` | `thread-list/thread-list` |

- The rail's `Use bb sidebar` button and Bot Mode settings' sidebar buttons switch either way at runtime through `useSdk().system.uiPreferences`.
- `bb.onInstall` selects the OpenBot slots once right after install; it does not run on update/reload/restart, so a later user choice is preserved. Reinstalling after removal runs it again.

## Apps

Apps are HTTP MCP servers a Bot can use. The Apps page manages them; the plugin does not implement OpenBot's organization OAuth/connection layer.

- **Model**: `App = { id, title, url, source ("custom"|"catalogue"), vendor, summary, enabled, status ("connected"|"not-connected"|"needs-attention"), hasCredential, tools: AppTool[], skippedTools, toolsRefreshedAt, lastError, createdAt, updatedAt }`; `AppTool = { name, ref ("<appId>/<tool>"), description, effect ("read"|"write"), destructive }`.
- **Probing**: `lib/mcp-client.ts` performs the Streamable HTTP MCP handshake (`initialize`, `notifications/initialized`, paginated `tools/list`) with a 15 s timeout, accepting JSON or SSE responses and tracking `mcp-session-id`. Tools with names outside `[A-Za-z0-9_.-]{1,128}` are listed in `skippedTools`; `readOnlyHint` maps to `effect: "read"` (otherwise `"write"`) and `destructiveHint` to `destructive`. The client never calls a tool.
- **Headers**: request headers are saved as JSON in `apps.headers_json` and passed only to the remote server. They are never included in RPC output; `hasCredential` reports whether any are saved. Updating headers or URL clears the old tools and re-probes; sending `headers: null` removes saved headers.
- **Status**: `needs-attention` when the last probe failed (`lastError` keeps the last successful tools and timestamp), `not-connected` when disabled, otherwise `connected`. Turning an app on after a failure re-probes.
- **Per-Bot grants**: `App.botIds` is the list of Bots allowed to use the app. `apps.create`/`apps.update` accept `botIds` (deduped); an empty list means no Bot can use it. `grantsBot(row, botId)` enforces this in both `contributableServers(botId)` and `promptText(botId)`. The Bot detail Apps tab edits this list with one checkbox per app.
- **Agent surface**: connected apps are contributed through `bb.agents.experimental_contributeMcpServers` for bound Bot threads (up to 16 servers) and listed in the Bot's prompt with their tool names. Only apps granted to the current Bot are contributed. No app tools are registered as `bot_mode_*` tools; they arrive as MCP tools from their own server. There is no catalogue, OAuth flow, per-tool grant list or proactive event feed on this single-user machine.
- **UI**: the Apps page shows the number of Bots assigned to each app; assigning individual Bots happens on the Bot's Apps tab.
- **UI**: `AppsPage` has a 250 ms debounced search, Add app and Edit dialogs (name, URL, optional summary on create, `Name: value` header lines, remove-saved-headers checkbox), Refresh/Reconnect, Turn on/Turn off, and a remove confirmation.

## Bots

Bots are the persistent agent profiles in `bots`. The Bots page lists active Bots pinned first, offers a Templates tab, reveals archived Bots on request and pins/unpins a Bot. A Bot's detail page is organised into tabs: Overview (instructions, ACP agent and model), Conversations, Routines, Proactivity, Memory (working memory and sources), Skills, Apps and Settings (pin, duplicate, archive/restore, delete).

- **Templates**: `BOT_TEMPLATES` in `lib/bot-templates.ts` is code-defined (`plan-my-day`, `researcher`, `inbox-triage`, `meeting-notes`, `project-tracker`) with a title, role, description, avatar seed and starter instructions. `bots.templates` returns them; creating a Bot from a template sends the template fields through `bots.create`.
- **Pinning**: `bots.pinned` is a boolean (default false) exposed on `Bot` and returned by `bots.create`/`bots.update`. Pinned Bots sort first in `useOrderedBots` and the Bots page; the Chief of Staff is not pinned by default.
- **Duplicating**: `bots.duplicate({ botId, name? })` copies the profile fields (role, instructions, avatar, memory, ACP agent/provider and model) into a new unpinned Bot; conversations are not copied. The default name is `<original name> copy`, trimmed and capped at 120 chars. It runs through the `"registry"` serial key and publishes.
- **Conversations**: `bots.conversations({ botId })` returns `{ botId, mainThreadId, conversations: [{ threadId, isMain, busy, status, title, archived }] }`, using the same `listBotsWithConversations()` scan as `bots.list`. The Conversations tab lists them and opens one with `toThread`.
- **Editing**: the setup dialog edits name, role, avatar seed, instructions and working memory through `bots.update`. New Bot creation accepts instructions and working memory too.
- **Deletion**: `bots.remove` deletes the Bot and unbinds its conversations; the Chief of Staff cannot be deleted until another Bot is made chief.

## Activity and approvals (and what maps where)

`service.listActivity({ botId?, limit? })` merges the records the plugin already keeps into one newest-first feed: `needs-you` and `approval` rows from `needs_you` (`at` = `resolvedAt ?? createdAt`), `review` rows, `message` rows, `artifact` saves (`art_…:v`), `routine` runs, and Chief of Staff `look`s. A `botId` filter matches the Bot as actor or recipient (reviews appear for reviewer and worker; messages for sender and recipient). Default limit 100, max 200. There is no separate audit table.

OpenBot's other three sections map as follows, and are deliberately not rebuilt here:

- **Computer** (screen, terminal, take control, per-agent container): bb runs agents on this machine with its own shell and file tools, so the plugin has no separate computer to show or control. No per-Bot container, screen stream, or take-control action exists.
- **Vault** (saved logins and keys): the plugin stores no credentials. App request headers are write-only (`hasCredential` only) and everything else belongs to bb, the OS, or the agent runtime.
- **Approvals**: bb core decides which tools an agent may run. The plugin records a Bot's approval requests as `needs_you` items with `kind: "approval"`; the Bot detail page's Approvals tab lists them and lets you allow (`resolved`) or deny (`dismissed`), which records the answer for the Bot without changing bb permissions.

## Moving conversations, reach, and what bb owns

Remaining OpenBot areas map onto bb rather than the plugin:

- **Reaching you**: needs-you `Now` items count in the snapshot and badge at once; push delivery is bb's own (Settings → Devices). The Chief of Staff "Reaching you" panel says so and links there. No email/Slack/Teams delivery.
- **Settings**: personal settings (appearance, account, API keys, providers, sessions, usage) belong to bb. The plugin's settings are proactivity, `chiefBriefEnabled`/`briefHour`/`briefDays`, `checkinIntervalHours`, sidebar preferences in `bot_state`, and per-Bot instructions, memory, skills, apps, and agent choice.
- **Models and providers**: per-Bot agent choice is `agentProviderId`/`agentModel` (ACP agents); the model catalogue belongs to bb.
- **Importing history**: `memory.import` brings text in and files it in Basic Memory as unreviewed memories.
- **Teams, admin, multi-user, voice, desktop/mobile clients**: out of scope for a single-user local plugin. Administrator scoping, shared use, SSO/SCIM, org audit export, and voice sessions do not exist here.

## RPC contract (`contract.ts`)

`rpcContract` is defined with `defineRpcContract`; `server.ts` registers every method in `bb.rpc.register`. Input/output shapes are the Zod schemas in `contract.ts`. Null-input methods take `null`.

| Method | Input | Output |
| --- | --- | --- |
| `snapshot` | `null` | `{ bots: Bot[], bindings: { threadId, botId, isMain }[], needsYouOpenCount, settings, proactivity: Record<botId, Proactivity>, routines: Routine[], chiefId }` |
| `bots.create` | `{ name, role?, instructions?, avatar?, memory?, agentProviderId?, agentModel?, pinned? }` | `Bot` |
| `bots.update` | `{ botId, name?, role?, instructions?, avatar?, memory?, order?, pinned?, isChief?, archived?, agentProviderId?, agentModel? }` (at least one field) | `Bot` |
| `bots.remove` | `{ botId }` | `{ ok: true, botId, unboundThreadIds: string[] }` |
| `bots.get` | `{ botId }` | `Bot` |
| `bots.list` | `null` | `Bot[]` |
| `bots.templates` | `null` | `BotTemplate[]`: `{ id, title, role, description, avatar, instructions }` |
| `bots.duplicate` | `{ botId, name? }` | `Bot` (new unpinned copy of the profile) |
| `bots.conversations` | `{ botId }` | `{ botId, mainThreadId: string \| null, conversations: ConversationSummary[] }` |
| `agents.list` | `null` | `AcpAgent[]` (`{ id, displayName, enabled, available }`, ACP providers only) |
| `agents.setEnabled` | `{ providerId, enabled }` | refreshed `AcpAgent[]`; unknown/non-ACP id throws `ACP agent not found: <id>` |
| `threads.bind` | `{ threadId, botId, isMain? }` | `{ threadId, botId, isMain }` |
| `threads.unbind` | `{ threadId }` | `{ ok: true, removed: boolean }` |
| `threads.start` | `{ botId, request: NewThreadRequest, makeMain? }` (request provider/model are overridden by the resolved ACP agent) | `{ threadId }` |
| `threads.search` | `{ query }` (trimmed, 2-200 chars) | `ConversationSearchResult[]`: `{ threadId, title, updatedAt, pinned, matches: [{ kind: "title"\|"bot"\|"user"\|"assistant", text, createdAt }] }` |
| `threads.promptPreview` | `{ threadId }` | `PromptPreview` (above) |
| `needsYou.list` | `{ status? }` | `NeedsYouItem[]` |
| `needsYou.add` | `{ botId?, threadId?, kind, urgency? ("now"\|"today", default "today"), title, detail? }` | `NeedsYouItem` (flat item, not wrapped; a `held_…` item when held back by the Chief of Staff) |
| `needsYou.resolve` | `{ id, status: "resolved"\|"dismissed" }` | `{ item: NeedsYouItem }` (also resolves a held-back item by id) |
| `chief.state` | `null` | `ChiefState`: `{ botId (nullable), paused, intervalHours, briefEnabled, briefHour, briefDays, lastLookAt, nextLookAt, coverage: ChiefCoverageEntry[], apps: ChiefAppEntry[], instructions, instructionVersion, instructionVersions }` |
| `chief.schedule.set` | `{ paused?, intervalHours?, briefEnabled?, briefHour?, briefDays? }` (at least one) | `ChiefState` |
| `chief.coverage.set` | `{ bots: [{ botId, covered, route: "chief"\|"direct" }] }` | `ChiefState` |
| `chief.apps.set` | `{ apps: [{ appId, enabled }] }` | `ChiefState` (unknown app throws `App not found: <id>`) |
| `chief.instructions.save` | `{ text, note? }` | `ChiefState` (adds a version) |
| `chief.instructions.restore` | `{ version }` | `ChiefState` (current text becomes that version) |
| `chief.instructions.reset` | `null` | `ChiefState` (adds a `Reset to default` version) |
| `chief.lookNow` | `null` | `ChiefLook` (sends the look prompt and records it) |
| `chief.looks.list` | `null` | `ChiefLook[]` newest first |
| `chief.heldBack.list` | `null` | `ChiefHeldBackItem[]` newest first |
| `chief.heldBack.raise` | `{ itemId }` | `NeedsYouItem` (`urgency: "now"`, idempotent) |
| `chief.tasks.list` | `null` | `ChiefTasks`: `{ needsYou: NeedsYouItem[], beingHandled: ChiefTaskInFlight[], doneToday: NeedsYouItem[] }` |
| `chief.made.list` | `null` | `{ items: ChiefMadeItem[] }` (artifacts from covered Bots) |
| `activity.list` | `{ botId?, limit? (1-200, default 100) }` | `{ items: ActivityItem[] }` newest first |
| `proactivity.get` | `{ botId }` | `Proactivity` |
| `proactivity.set` | `{ botId, enabled, focuses }` | `Proactivity` |
| `routines.list` | `null` | `Routine[]` (enabled first, soonest next run) |
| `routines.create` | `{ botId, name, instruction, cron, timezone? ("UTC"), enabled? (true) }` | `Routine`; validates cron/timezone and computes `nextRunAt` |
| `routines.update` | `{ routineId, name?, instruction?, cron?, timezone?, enabled? }` (at least one field) | `Routine`; reschedules when cron/timezone/enabled changes |
| `routines.delete` | `{ routineId }` | `{ ok: true, routineId }` |
| `routines.pause` | `{ routineId }` | `Routine` (`enabled: false`, `nextRunAt: null`) |
| `routines.resume` | `{ routineId }` | `Routine` (`enabled: true`, recomputed `nextRunAt`) |
| `routines.run` | `{ routineId }` | `RoutineRun`; paused routine is refused |
| `routines.runs` | `{ routineId, limit? (1-100, default 50) }` | `RoutineRun[]` newest first |
| `settings.get` | `null` | `BotModeSettings` |
| `settings.update` | partial `BotModeSettings` (at least one field; `briefHour` 0–23, positive `checkinIntervalHours` ≤720, non-empty `briefDays`) | `BotModeSettings` |
| `reviews.record` | `{ workerBotId, threadId, verdict, notes?, notifyWorker? }` | `{ review: Review, notification: { requested, notified, delivery?, error? } }` |
| `reviews.list` | `{ workerBotId?, threadId?, limit? (1-200, default 50) }` | `Review[]` |
| `messages.list` | `{ limit? (1-200, default 100) }` | `BotMessage[]` |
| `memory.status` | `null` | `{ available, bin, project, version, error, prompt }` |
| `memory.list` | `{ query?, scope?, botId?, reviewState?, enabled?, page? (≥1, default 1), pageSize? (1-100, default 50) }` | `{ items: MemoryItem[], total, page, pageSize, hasMore }` — server-side search via Basic Memory, not client filtering |
| `memory.create` | `{ content (trimmed 1-6000), scope? ("shared" default), botId? (required for bot scope) }` | `MemoryItem` (created confirmed, formedBy person) |
| `memory.update` | `{ id, content?, enabled?, reviewState?: "confirmed" }` | `MemoryItem` (preserves provenance; marks `edited` when content changes) |
| `memory.delete` | `{ id }` | `{ ok: true, id }` |
| `memory.import` | `{ text (1-200000), sourceApp?, botId? }` | `{ imported: MemoryItem[], skipped: number }` |
| `memory.projects` | `null` | `{ projects: { name, permalink, localPath, isDefault }[] }` |
| `memory.sources.list` | `{ botId? }` | `{ sources: MemorySource[] }`; enabled sources are refreshed when older than 15 minutes |
| `memory.sources.add` | `{ botId, project, title? }` | `MemorySource` (validated against Basic Memory projects, synced immediately) |
| `memory.sources.sync` | `{ id }` | `MemorySource` (succeeded with `imported` note count, or error state) |
| `memory.sources.setEnabled` | `{ id, enabled }` | `MemorySource` |
| `memory.sources.remove` | `{ id }` | `{ ok: true, id }` |
| `skills.status` | `null` | `{ available, bin, project, version, error }` |
| `skills.list` | `{ query?, botId?, reviewState? }` | `{ skills: SkillItem[], total }` |
| `skills.get` | `{ slug }` | `SkillItem` |
| `skills.create` | `{ slug?, title, summary?, instructions, tools?, botIds? }` | `SkillItem` (origin person, confirmed) |
| `skills.update` | `{ slug, title?, summary?, instructions?, tools?, botIds?, reviewState?: "confirmed" }` | `SkillItem` |
| `skills.delete` | `{ slug }` | `{ ok: true, slug }` |
| `artifacts.list` | `{ search?, kind?, view? ("all"\|"mine"\|"shared"\|"pinned", default "all"), limit? (1-200, default 50), offset? (default 0) }` | `{ items: ArtifactSummary[], total }` most recently updated first |
| `artifacts.get` | `{ artifactId, version? }` | `ArtifactDetail`: `{ artifact, version, versions, comments, grants }` |
| `artifacts.create` | `{ title, kind, content, note? }` | `{ artifact: ArtifactSummary, version: ArtifactVersion }` |
| `artifacts.rewrite` | `{ artifactId, ifVersion, content, note? }` | `ArtifactWriteOutput`; stale `ifVersion` throws conflict with the current version |
| `artifacts.edit` | `{ artifactId, ifVersion, edits: [{ old, new }], file?, note? }` | `ArtifactWriteOutput`; exact single-match edits applied all-or-none |
| `artifacts.patch` | `{ artifactId, ifVersion, operations, note? }` | `ArtifactWriteOutput`; RFC-6902 JSON Patch |
| `artifacts.rename` | `{ artifactId, title }` | `ArtifactSummary` |
| `artifacts.restore` | `{ artifactId, version, ifVersion, note? }` | `ArtifactWriteOutput` (restores as a new version) |
| `artifacts.pin` | `{ artifactId, pinned }` | `ArtifactSummary` |
| `artifacts.share` | `{ artifactId, visibility?, add?: [{ who, role }], remove?: string[] }` | `{ artifact: ArtifactSummary, grants: ArtifactGrant[] }` |
| `artifacts.delete` | `{ artifactId }` | `{ ok: true, artifactId }` |
| `artifacts.duplicate` | `{ artifactId, title?, version? }` | `ArtifactSummary` |
| `artifacts.export` | `{ artifactId, format, version? }` | `{ artifactId, version, name, mimeType, sizeBytes, url }` |
| `artifacts.comments.list` | `{ artifactId }` | `ArtifactComment[]` |
| `artifacts.comments.add` | `{ artifactId, body, version?, parentId?, quote? }` | `ArtifactComment` |
| `artifacts.comments.resolve` | `{ commentId, resolved }` | `ArtifactComment` |
| `artifacts.comments.delete` | `{ commentId }` | `{ ok: true, commentId }` |
| `apps.list` | `{ search? }` | `App[]` sorted by title |
| `apps.create` | `{ title, url, headers?, summary?, vendor?, enabled?, botIds? }` | `App` (probes immediately; status may be `needs-attention`) |
| `apps.update` | `{ appId, title?, url?, headers? (null clears), enabled?, botIds? }` (at least one field) | `App`; re-probes when URL/headers change or when re-enabled after an error |
| `apps.refresh` | `{ appId }` | `App`; re-probes and records `lastError`/tools |
| `apps.delete` | `{ appId }` | `{ ok: true, appId }` |

`Bot`: `{ id, name, role, instructions, avatar, memory, order, pinned, isChief, archived, agentProviderId, agentModel, createdAt, updatedAt }`.
`BotTemplate`: `{ id, title, role, description, avatar, instructions }`.
`ConversationSummary`: `{ threadId, isMain, busy, status, title, archived }`.
`AcpAgent`: `{ id, displayName, enabled, available }`.
`NeedsYouItem`: `{ id, botId, threadId, kind, urgency ("now"|"today"), title, detail, status, createdAt, resolvedAt }`.
`ChiefCoverageEntry`: `{ botId, covered, route ("chief"|"direct") }`.
`ChiefAppEntry`: `{ appId, title, enabled }`.
`ChiefLook`: `{ id, trigger ("schedule"|"brief"|"look-now"|"bot-raised"), startedAt, finishedAt, bots: string[], raised: { botId, title, heldBack }[], note }`.
`ChiefHeldBackItem`: `{ id, botId, kind, title, detail, createdAt, raised }`.
`ChiefState`: `{ botId, paused, intervalHours, briefEnabled, briefHour, briefDays, lastLookAt, nextLookAt, coverage, apps, instructions, instructionVersion, instructionVersions: ChiefInstructionVersion[] }`.
`ChiefTaskInFlight`: `{ botId, botName, threadId, title, busy, status }`.
`ChiefMadeItem`: `{ artifactId, title, kind, botId, botName, updatedAt }`.
`ActivityItem`: `{ id, kind ("needs-you"|"approval"|"review"|"message"|"artifact"|"routine"|"look"), at, botId (nullable), botName (nullable), title, detail, threadId (nullable) }`.
`Review`: `{ id, reviewerBotId, workerBotId, threadId, verdict, notes, createdAt }`.
`BotMessage`: `{ id, fromBotId, toBotId, fromThreadId, toThreadId, kind, body, status, createdAt }`.
`MemoryItem`: `{ id, filePath, permalink, title, content, scope ("shared"|"bot"), botId, formedBy ("person"|"bot"|"import"), reviewState ("confirmed"|"unreviewed"), enabled, edited, sourceApp, provenance, observedAt, createdAt, updatedAt }`.
`MemorySource`: `{ id, filePath, title, project, botId, enabled, syncStatus ("idle"|"running"|"succeeded"|"error"), lastSyncAt, imported, createdAt, updatedAt }`.
`SkillItem`: `{ slug, filePath, permalink, title, summary, instructions, tools, botIds, origin ("person"|"bot"|"import"), reviewState ("confirmed"|"proposed"), importedFrom, proposedByBotId, createdAt, updatedAt }`.
`ArtifactSummary`: `{ id, title, kind, visibility, pinned, author: { kind, id, name }, source: { threadId, botId }, currentVersion, versionCount, createdAt, updatedAt }`.
`ArtifactVersion`: `{ artifactId, version, content, author, note, restoredFrom, current, createdAt }`.
`ArtifactComment`: `{ id, artifactId, version, parentId, author, body, quote, createdAt, resolvedAt }`.
`ArtifactGrant`: `{ who, role ("viewer"|"editor"), kind ("member"|"team"|"invited") }`.
`App`: `{ id, title, url, source ("custom"|"catalogue"), vendor, summary, enabled, status ("connected"|"not-connected"|"needs-attention"), hasCredential, tools: AppTool[], skippedTools, botIds: string[], toolsRefreshedAt, lastError, createdAt, updatedAt }`.
`AppTool`: `{ name, ref, description, effect ("read"|"write"), destructive }`.

Notes for the frontend:

- `bots.create` trims `name`, `role`, and `avatar`; `instructions` and `memory` preserve whitespace. IDs match `^bot_[a-f0-9]+$`; `order` auto-increments (`max(sort_order) + 1`, first bot 0).
- Mutations are serialized per key in `server.ts`: `"registry"` (bots, including duplicate, starts), `thread:<id>` (bind/unbind), `"needs-you"`, `proactivity:<botId>`, `"settings"`, `review:<threadId>`, `"agents"`, `"memory"`, `"skills"`, `"artifacts"`, `"apps"`, `"chief"`; all call the service and publish on success (artifact and app handlers wrap `service.publish()` via `mutateArtifacts` / `mutateApps`).
- `reviews.record` has no `reviewerBotId` input: it attributes the review to the current Chief of Staff (`service.ensureChief().id`) and has no reviewer thread id (so the optional notification, if requested, has an unidentified-sender-thread frame). The agent tool path passes the calling chief's real id and `ctx.threadId`.
- `reviews.record` does not throw when notification fails; inspect `notification.notified` / `notification.error` (the tool path converts that into an `isError` result while keeping the review). `messages.list` includes failed attempts (`status: "failed"`).
- `snapshot.proactivity` includes an entry (default or stored) for every bot, including the chief. `needsYouOpenCount` counts `status = "open"` only.
- Archived bots remain in `snapshot.bots` with `archived: true`; `threads.bind`/`start` and message delivery to them are refused with explicit errors.

## CLI (`bb bot-mode`)

Registered once via `bb.cli.register({ name: "bot-mode", ... })` in `lib/bots-cli.ts` with commands metadata and `run(argv, ctx)`. Output is emitted on stdout/stderr and errors return `exitCode: 1` with the real message; `--json` output is stable JSON. `ctx.threadId` supplies the bound sender conversation when present.

```text
bb bot-mode list [--json]
bb bot-mode message <bot-id-or-name> <message> [--thread <threadId>] [--json]
bb bot-mode needs-you list [--status open|resolved|dismissed] [--json]
bb bot-mode needs-you add <approval|decision|blocked|review> <title> [--detail <text>] [--bot <bot-id-or-name>] [--thread <threadId>] [--json]
bb bot-mode needs-you resolve <id> [--status resolved|dismissed] [--json]
bb bot-mode bind <threadId> <bot-id-or-name> [--main] [--json]
```

- `list --json`: `{ bots, total }` where each bot is a `BotSummary` from `listBotsWithConversations()`. Table mode has header `BOT ID (MESSAGE TARGET)\tNAME\tROLE\tCHIEF\tARCHIVED\tMAIN CONVERSATION\tCONVERSATIONS`, conversation annotations `[main]`, `[busy]`, and a footer `Message: bb bot-mode message <bot-id> "Your message"`.
- `message`: resolves bot by id or exact name (case-sensitive exact match; ambiguous duplicate names list ids). `--thread` overrides the recipient conversation. JSON receipt: `{ botId, threadId, delivery, messageId, ...(queued ? { queuedMessageId, waitingOn } : {}) }`. Human text: `Sent to|Queued for <name> (<id>), conversation <threadId>. This confirms delivery acceptance, not a reply.` Failures exit 1 with stderr `Failed to deliver message to ...`.
- `needs-you add`: `--bot` optional; `--thread` optional; falls back to `ctx.threadId` as sender/attachment when bound. JSON prints `{ item }`; text prints the added item id. `needs-you list`: `{ items, total, openCount }` JSON, TSV table otherwise (`ID\tKIND\tSTATUS\tBOT\tTHREAD\tTITLE\tDETAIL`), or `No needs-you items.`. `needs-you resolve`: JSON prints `{ item }`; text prints `Resolved|Dismissed needs-you item <id>: <title>`.
- `bind`: binds thread to bot; `--main` sets main. JSON prints `{ binding: { threadId, botId, isMain } }`; text prints `Bound conversation <threadId> to <name> (<id>).` (with ` as main` when main).
- Options parse `--flag` and `--key value` (no `--key=value` form); repeated options error (`Repeated option: ...`), missing value errors, unknown options error. Use `--` before positional values that begin with `--`. `--help`/`-h` prints usage and exits 0.
- Error strings include `Bot not found: "<key>"...`, `Several bots are named "<key>" (...)`, `Message must contain 1-12000 characters.`, `Kind must be one of: approval, decision, blocked, review`, `Status must be one of: ...`.

## Events and hooks used

- `bb.events.on("thread.created", ({ thread }) => service.rememberLink(thread))`
- `bb.events.on("experimental_thread.parentChanged", ({ thread }) => service.rememberLink(thread))`
- `bb.events.on("thread.deleted", ({ thread }) => service.forgetThread(thread.id))` — drops the binding so deleted conversations leave the Bot Mode UI.
- `bb.experimental_hooks.on("message.dispatch", ...)` as described under starts; always returns `{ action: "proceed" }`.
- `bb.onInstall(async () => applySidebarMode(bb.sdk.system.uiPreferences, "openbot"))` — selects OpenBot's sidebar slots once at install.
- `bb.realtime.publish("bot-mode-changed", snapshot)` on every mutation (bot CRUD, binding changes, starts, needs-you add/resolve, proactivity/settings changes, review recorded, message status updates). Successful-only `threads.unbind` with `removed: false` does not publish.

## Build, test, and limitations

Commands (all run in this repo, no install/reload/commit performed):

```bash
npx tsc --noEmit      # typecheck
npm test              # vitest run (fake host)
bb plugin build       # build
```

Tests use `@get-bb/plugin-sdk/testing` `createFakePluginHost` with a fixture that stubs `threads.list/get/listRunning/send/spawn/timeline/output` and `providers.catalog/setEnabled/models` (enabled `acp-hermes-agent` with models `hermes-default`/`hermes-fast`, enabled `acp-fx`, plus non-ACP `pi` in the catalog) and exercises real plugin wiring. Fake-browser `renderSlot` tests in `tests/app-ui.test.tsx` stub `system.uiPreferences` and assert SDK calls. UI tests now cover the sidebar toggle and ACP agent enable/disable as well as existing pages and settings. The fake host tracks thread-creating calls and holds `thread.created` events emitted during `spawn` until the call settles; the fixture schedules event delivery with `queueMicrotask` instead of awaiting inside `spawn` to avoid a deadlock. RPC calls with null input must pass `null` explicitly (`app.rpc("snapshot", null)`).

Known SDK/foundation limitations in this phase:

- **No SDK prompt-preview registration API found.** `threads.promptPreview` is computed on the server from the same `agentConfigurationFor` / `botInstructions` / `toolGuidanceForBot` used by `bb.agents.configure`; it is not sourced from a host preview hook.
- **`bb.agents.configure` is synchronous and side-effect-free.** Owner resolution there uses only `store.cachedOwner` and cached `thread_links`; truly unknown ancestry may yield an empty configuration on the first call before events/cache warm up. Tool/CLI/RPC paths use async `resolveOwner` with lazy `threads.get` lookups.
- **Thread API arg types are not exported** from `@get-bb/plugin-sdk` (`ThreadListArgs`, `ThreadSendArgs`, `ThreadSpawnArgs`), so call sites rely on SDK method parameter inference and tests cast recorded args.
- **Scheduler timing is process-local.** The 30-second `setInterval` runs inside the plugin host process; missed runs while bb is stopped are not backfilled, and a due routine simply runs on the first tick after startup. An in-process guard prevents overlapping ticks.
- **Routines need a bound conversation.** There is no automatic conversation creation for routines; a Bot without a binding produces a failed run with that error until a conversation is bound.
- **No wait/recheck policy** in the `message.dispatch` hook; it always proceeds. `bot_starts` markers are cleanup/idempotency support for `threads.start`.
- **No automatic Hermes profile discovery**: per-profile ACP agents (`hermes -p <profile> acp`) must already be registered with `provider-acp` (custom agents); Bot Mode lists whatever ACP providers the host catalog exposes and lets the user enable or disable them.
- **Review notification errors do not roll back the review**: the RPC returns `{ review, notification: { requested, notified: false, error } }`; the tool returns `isError: true` with details while the review remains logged.
- **No host command collision fallback is implemented here** beyond the SDK default warning; `bb bot-mode` is the registered command name.
- **Artifact sharing is local-only.** Visibility and grants are stored and public views are served without auth, but nothing enforces per-grant access on this single-user machine, and the `shared` list view returns nothing. Access requests from agent tools report `already_have_access`.
- **Artifact page artifacts render inside a scriptless sandboxed iframe.** Page `packages` metadata is accepted but no package bundling or React compilation happens; page HTML runs as plain HTML/CSS. Previews do not load external scripts.
- **Artifact export is a subset.** PDF, DOCX, PPTX, PNG and XLSX appear in the contract's format enum for parity but are rejected by the local exporter with the supported list; the UI offers only per-kind supported formats.
