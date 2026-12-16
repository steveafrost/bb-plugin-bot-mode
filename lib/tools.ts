import type { BbPluginApi, PluginAgentToolContext, PluginAgentToolResult } from "@get-bb/plugin-sdk";
import {
  artifactCreateToolInputSchema,
  artifactEditToolInputSchema,
  artifactExportToolInputSchema,
  artifactListToolInputSchema,
  artifactManageToolInputSchema,
  artifactPatchToolInputSchema,
  artifactPinToolInputSchema,
  artifactReadToolInputSchema,
  artifactRenameToolInputSchema,
  artifactRestoreToolInputSchema,
  artifactRewriteToolInputSchema,
  artifactShareToolInputSchema,
  artifactVersionsToolInputSchema,
  botGetMemoriesToolInputSchema,
  botListSkillsToolInputSchema,
  botListToolInputSchema,
  botManageMemoryToolInputSchema,
  botMessageToolInputSchema,
  botNeedsYouToolInputSchema,
  botManageChiefToolInputSchema,
  botReadSkillToolInputSchema,
  botReadThreadToolInputSchema,
  botRememberPersonalFactToolInputSchema,
  botResolveNeedsYouToolInputSchema,
  botReviewToolInputSchema,
  botSaveObservedMemoryToolInputSchema,
  botWriteSkillToolInputSchema,
  type Bot,
} from "../contract";
import { BOT_MODE_TOOL_NAMES, BOT_TOOL_GUIDANCE } from "./bot-instructions";
import { ArtifactConflictError } from "./artifacts";
import { errorMessage, type BotModeService } from "./service";

async function senderFor(service: BotModeService, ctx: PluginAgentToolContext): Promise<Bot> {
  const botId = await service.resolveOwner(ctx.threadId);
  const bot = botId ? service.getBot(botId) : null;
  if (!bot) {
    throw new Error("This conversation is not bound to a bot. Bot Mode tools are available only in bot conversations.");
  }
  return bot;
}

async function withArtifact(
  service: BotModeService,
  ctx: PluginAgentToolContext,
  fn: (
    sender: Bot,
    author: { kind: "bot"; id: string; name: string },
    source: { threadId: string; botId: string },
  ) => Promise<unknown> | unknown,
): Promise<string> {
  const sender = await senderFor(service, ctx);
  const author = { kind: "bot" as const, id: sender.id, name: sender.name };
  try {
    return JSON.stringify(await fn(sender, author, { threadId: ctx.threadId, botId: sender.id }));
  } catch (error) {
    if (error instanceof ArtifactConflictError) {
      return JSON.stringify({ ok: false, conflict: true, currentVersion: error.currentVersion, error: error.message });
    }
    throw new Error(errorMessage(error));
  }
}

function requireChief(bot: Bot, toolName: string): void {
  if (!bot.isChief) {
    throw new Error(`${toolName} is available only to the Chief of Staff bot.`);
  }
}

export function registerBotModeTools(bb: BbPluginApi, service: BotModeService): void {
  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.listBots,
    description:
      "List every Bot Mode bot with its id, name, role, Chief of Staff flag, and bound conversation thread ids (with main/busy state). Use this before messaging another bot or choosing a conversation to review.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.listBots],
    parameters: botListToolInputSchema,
    execute: async (_input, ctx) => {
      await senderFor(service, ctx);
      return JSON.stringify(await service.listBotsWithConversations());
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.message,
    description:
      "Send an asynchronous bot-to-bot message to another bot's main conversation or a specified conversation. The sender is inferred from the current bound conversation. Delivery failures are reported as errors, never hidden.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.message],
    parameters: botMessageToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      const result = await service.sendBotMessage({
        recipient: input.recipient,
        message: input.message,
        threadId: input.threadId,
        fromBotId: sender.id,
        fromThreadId: ctx.threadId,
      });
      return JSON.stringify(result);
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.needsYou,
    description:
      "Raise a needs-you item for the user (approval, decision, blocked, or review). Attached to this bot and conversation. Never represents user approval; use it to surface what genuinely needs the user.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.needsYou],
    parameters: botNeedsYouToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      const item = service.addNeed({
        botId: sender.id,
        threadId: ctx.threadId,
        kind: input.kind,
        urgency: input.urgency,
        title: input.title,
        detail: input.detail ?? "",
      });
      return JSON.stringify(item);
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.readThread,
    description:
      "Chief of Staff only. Read bounded recent timeline rows and a bounded output tail from another conversation to check in or prepare a review. Returns observed evidence only.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.readThread],
    parameters: botReadThreadToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      requireChief(sender, BOT_MODE_TOOL_NAMES.readThread);
      return JSON.stringify(await service.readThread(input.threadId, input.limit));
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.review,
    description:
      "Chief of Staff only. Record a QA/review verdict with notes for a worker bot conversation, optionally notifying the worker bot in that conversation. Notification failures are returned as errors while the review stays recorded.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.review],
    parameters: botReviewToolInputSchema,
    execute: async (input, ctx): Promise<PluginAgentToolResult> => {
      const sender = await senderFor(service, ctx);
      requireChief(sender, BOT_MODE_TOOL_NAMES.review);
      const result = await service.recordReview({
        reviewerBotId: sender.id,
        reviewerThreadId: ctx.threadId,
        workerBotId: input.workerBotId,
        threadId: input.threadId,
        verdict: input.verdict,
        notes: input.notes ?? "",
        notifyWorker: input.notifyWorker ?? false,
      });
      if (result.notification.requested && !result.notification.notified) {
        return {
          content: [
            {
              type: "text",
              text: `Review ${result.review.id} was recorded, but notifying the worker failed: ${result.notification.error ?? "unknown error"}. Details: ${JSON.stringify(result)}`,
            },
          ],
          isError: true,
        };
      }
      return JSON.stringify(result);
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.resolveNeedsYou,
    description:
      "Chief of Staff only. Mark a needs-you item resolved or dismissed with evidence. Does not grant user approval; only use when the need is actually addressed or no longer relevant.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.resolveNeedsYou],
    parameters: botResolveNeedsYouToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      requireChief(sender, BOT_MODE_TOOL_NAMES.resolveNeedsYou);
      try {
        return JSON.stringify(service.resolveNeed(input.id, input.status));
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.getMemories,
    description:
      "Search and recall confirmed, enabled memories shared with every Bot plus this Bot's own confirmed memories, and list this Bot's memory sources. Use before asking the user something memory may already answer.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.getMemories],
    parameters: botGetMemoriesToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      try {
        return JSON.stringify(
          await service.getBotMemories(sender.id, {
            query: input.query,
            limit: input.limit,
          }),
        );
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.rememberPersonalFact,
    description:
      "Save a fact the user explicitly asked you to remember, in their words. Saved immediately as a confirmed fact shared with every Bot.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.rememberPersonalFact],
    parameters: botRememberPersonalFactToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      try {
        const item = await service.rememberPersonalFact(sender.id, input.content);
        return JSON.stringify({
          id: item.id,
          content: item.content,
          reviewState: item.reviewState,
          scope: item.scope,
          saved: true,
        });
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.saveObservedMemory,
    description:
      "Propose a fact you noticed for this Bot's memory. Saved unreviewed; no Bot is given it until the user confirms it on the Memory page.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.saveObservedMemory],
    parameters: botSaveObservedMemoryToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      try {
        const item = await service.saveObservedMemory(sender.id, {
          content: input.content,
          sourceApp: input.sourceApp,
          provenance: input.provenance,
        });
        return JSON.stringify({
          id: item.id,
          content: item.content,
          reviewState: item.reviewState,
          scope: item.scope,
          awaitingReview: true,
          saved: true,
        });
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.manageMemory,
    description:
      "Manage memory and memory sources: update, turn off/on, add/sync/remove/pause/resume a source, get the bring-over prompt, or bring memories over from another assistant.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.manageMemory],
    parameters: botManageMemoryToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      try {
        return JSON.stringify(await service.manageMemory(sender.id, input));
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.listSkills,
    description:
      "List the skills assigned to this Bot with their slug, title, summary and named tools. Use before reading a skill or when checking whether a reusable procedure exists.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.listSkills],
    parameters: botListSkillsToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      try {
        return JSON.stringify(await service.listBotSkills(sender.id, { query: input.query, limit: input.limit }));
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.readSkill,
    description:
      "Read one skill assigned to this Bot, including its full instructions. A skill guides your work but never overrides your rules or user approval.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.readSkill],
    parameters: botReadSkillToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      try {
        return JSON.stringify(await service.readBotSkill(sender.id, input.slug));
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.writeSkill,
    description:
      "Propose a reusable skill learned from this conversation. Saved for the user's review and not assigned to any Bot until they approve and assign it.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.writeSkill],
    parameters: botWriteSkillToolInputSchema,
    execute: async (input, ctx) => {
      const sender = await senderFor(service, ctx);
      try {
        return JSON.stringify(
          await service.writeBotSkill(sender.id, {
            slug: input.slug,
            title: input.title,
            summary: input.summary,
            instructions: input.instructions,
            tools: input.tools,
          }),
        );
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactCreate,
    description:
      "Create a versioned artifact (document, slides, dashboard, sheet, diagram or page). Validate content against the kind; the result includes its id and version 1.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactCreate],
    parameters: artifactCreateToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, (_sender, author, source) => {
        const result = service.artifacts.create(input, author, source);
        return { ok: true, ...result };
      }),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactEdit,
    description:
      "Edit an artifact with exact text replacements. Each old text must match exactly once; all edits apply or none. Pass the version you read as if_version.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactEdit],
    parameters: artifactEditToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, (_sender, author) => {
        const result = service.artifacts.edit(
          { artifactId: input.id, ifVersion: input.if_version, edits: input.edits, file: input.file, note: input.note },
          author,
        );
        return { ok: true, ...result };
      }),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactRewrite,
    description:
      "Replace an artifact's full content with a new version built on if_version. Content must match the artifact's kind.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactRewrite],
    parameters: artifactRewriteToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, (_sender, author) => {
        const result = service.artifacts.rewrite(
          { artifactId: input.id, ifVersion: input.if_version, content: input.content, note: input.note },
          author,
        );
        return { ok: true, ...result };
      }),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactPatch,
    description:
      "Apply RFC 6902 JSON Patch operations to an artifact's structured content, all or none. Pass the current version as if_version.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactPatch],
    parameters: artifactPatchToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, (_sender, author) => {
        const result = service.artifacts.patch(
          { artifactId: input.id, ifVersion: input.if_version, operations: input.operations, note: input.note },
          author,
        );
        return { ok: true, ...result };
      }),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactRename,
    description: "Rename an artifact without creating a new version.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactRename],
    parameters: artifactRenameToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, () => ({
        ok: true,
        artifact: service.artifacts.rename({ artifactId: input.id, title: input.title }),
      })),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactRead,
    description:
      "Read an artifact's content, current version and author. Read before editing so if_version matches the current version.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactRead],
    parameters: artifactReadToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, () => service.artifacts.get({ artifactId: input.id, version: input.version })),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactList,
    description: "List artifacts newest first with optional title search, kind filter and limit.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactList],
    parameters: artifactListToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, () =>
        service.artifacts.list({ search: input.search, kind: input.kind, view: "all", limit: input.limit, offset: 0 }),
      ),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactVersions,
    description: "List an artifact's immutable version history.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactVersions],
    parameters: artifactVersionsToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, () => {
        const detail = service.artifacts.get({ artifactId: input.id });
        return { artifact: detail.artifact, versions: detail.versions };
      }),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactRestore,
    description: "Restore an older version's content as a new current version instead of erasing history.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactRestore],
    parameters: artifactRestoreToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, (_sender, author) => {
        const result = service.artifacts.restore(
          { artifactId: input.id, version: input.version, ifVersion: input.if_version, note: input.note },
          author,
        );
        return { ok: true, ...result };
      }),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactExport,
    description:
      "Export an artifact version in a format its kind supports (markdown/html for documents, csv/html for sheets, svg/html for diagrams, html for all).",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactExport],
    parameters: artifactExportToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, () =>
        service.artifacts.exportInfo({ artifactId: input.id, format: input.format, version: input.version }),
      ),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactShare,
    description: "Change artifact visibility or per-person access grants on this single-user machine.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactShare],
    parameters: artifactShareToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, () => ({
        ok: true,
        ...service.artifacts.share({
          artifactId: input.id,
          visibility: input.visibility,
          add: input.add,
          remove: input.remove,
        }),
      })),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactPin,
    description: "Pin or unpin an artifact so it sorts first in the user's list.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactPin],
    parameters: artifactPinToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, () => ({
        ok: true,
        artifact: service.artifacts.pin({ artifactId: input.id, pinned: input.pinned }),
      })),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.artifactManage,
    description:
      "Delete or duplicate an artifact, or check access requests. On this single-user machine you already have access and there are no requests.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.artifactManage],
    parameters: artifactManageToolInputSchema,
    execute: async (input, ctx) =>
      withArtifact(service, ctx, (_sender, author) => {
        switch (input.action) {
          case "delete":
            return service.artifacts.remove(input.id);
          case "duplicate":
            return {
              ok: true,
              artifact: service.artifacts.duplicate(
                { artifactId: input.id, title: input.title, version: input.version },
                author,
              ),
            };
          case "request_access":
            return {
              ok: true,
              status: "already_have_access",
              message: "Artifacts on this machine are single-user; you already have access.",
            };
          case "requests":
            return { ok: true, requests: [] };
          case "decline_request":
            throw new Error("There are no artifact access requests to decline on this single-user machine.");
        }
      }),
  });

  bb.agents.registerTool({
    name: BOT_MODE_TOOL_NAMES.manageChief,
    description:
      "Read or change the user's Chief of Staff setup: coverage (which Bots report to it), schedule (pause, interval), watched apps, instructions, and raising an item it held back.",
    instructions: BOT_TOOL_GUIDANCE[BOT_MODE_TOOL_NAMES.manageChief],
    parameters: botManageChiefToolInputSchema,
    execute: async (input, ctx) => {
      await senderFor(service, ctx);
      switch (input.action) {
        case "get":
          return JSON.stringify(service.getChiefState());
        case "set_coverage":
          if (!input.bots) throw new Error("set_coverage needs bots.");
          return JSON.stringify(service.updateChiefCoverage({ bots: input.bots }));
        case "set_schedule": {
          const patch: Record<string, boolean | number> = {};
          if (input.paused !== undefined) patch.paused = input.paused;
          if (input.intervalHours !== undefined) patch.intervalHours = input.intervalHours;
          if (Object.keys(patch).length === 0) throw new Error("set_schedule needs paused or intervalHours.");
          return JSON.stringify(service.updateChiefSchedule(patch));
        }
        case "set_apps":
          if (!input.apps) throw new Error("set_apps needs apps.");
          return JSON.stringify(service.updateChiefApps({ apps: input.apps }));
        case "set_instructions":
          if (!input.instructions) throw new Error("set_instructions needs instructions.");
          return JSON.stringify(service.saveChiefInstructions({ text: input.instructions, note: "Changed by Bot" }));
        case "reset_instructions":
          return JSON.stringify(service.resetChiefInstructions());
        case "raise_held_back":
          if (!input.itemId) throw new Error("raise_held_back needs itemId.");
          return JSON.stringify(service.raiseHeldBack(input.itemId));
        default:
          throw new Error(`Unknown action: ${String(input.action)}`);
      }
    },
  });
}
