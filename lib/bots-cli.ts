import type { BbPluginApi, PluginCliContext } from "@get-bb/plugin-sdk";
import { MESSAGE_MAX_CHARS } from "../contract";
import { errorMessage, type BotModeService } from "./service";

const USAGE = `bb bot-mode list [--json]
bb bot-mode message <bot-id-or-name> <message> [--thread <threadId>] [--json]
bb bot-mode needs-you list [--status open|resolved|dismissed] [--json]
bb bot-mode needs-you add <approval|decision|blocked|review> <title> [--detail <text>] [--bot <bot-id-or-name>] [--thread <threadId>] [--json]
bb bot-mode needs-you resolve <id> [--status resolved|dismissed] [--json]
bb bot-mode bind <threadId> <bot-id-or-name> [--main] [--json]

Messages are framed as bot-to-bot coordination and queue while the recipient conversation is busy.
--thread targets a conversation belonging to the recipient bot; otherwise its main conversation is used.
Sender identity comes from --thread when this CLI is invoked inside a bound conversation, or is identified as an
unidentified CLI caller. There is no --from override, and bot messages are never user approval.
Quote values containing spaces. Use -- before positional values beginning with --.`;

const BOT_KINDS = ["approval", "decision", "blocked", "review"] as const;
const NEEDS_STATUSES = ["open", "resolved", "dismissed"] as const;
const RESOLVE_STATUSES = ["resolved", "dismissed"] as const;

const shellQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;
const printable = (value: string): string => value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

interface ParsedArgs {
  help: boolean;
  json: boolean;
  flags: Set<string>;
  values: Map<string, string>;
  positional: string[];
}

function parseOptions(
  argv: string[],
  spec: { flags?: readonly string[]; values?: readonly string[] } = {},
): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    json: false,
    flags: new Set<string>(),
    values: new Map<string, string>(),
    positional: [],
  };
  const allowedFlags = new Set(spec.flags ?? []);
  const allowedValues = new Set(spec.values ?? []);
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--") {
      parsed.positional.push(...argv.slice(index + 1));
      break;
    }
    if (arg === "--help") {
      parsed.help = true;
      return parsed;
    }
    if (!arg.startsWith("--")) {
      parsed.positional.push(arg);
      continue;
    }
    if (seen.has(arg)) throw new Error(`Repeated option: ${arg}`);
    seen.add(arg);
    if (arg === "--json") {
      parsed.json = true;
      continue;
    }
    if (allowedFlags.has(arg)) {
      parsed.flags.add(arg);
      continue;
    }
    if (allowedValues.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
      index += 1;
      parsed.values.set(arg, value);
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  return parsed;
}

function resolveBotBySelector(service: BotModeService, selector: string) {
  const key = selector.trim();
  const bots = service.listBots();
  const byId = bots.find((bot) => bot.id === key);
  if (byId) return byId;
  const matches = bots.filter((bot) => bot.name === key);
  if (matches.length === 0) {
    throw new Error(`Bot not found: "${key}". Use "bb bot-mode list" to see bot ids and exact names.`);
  }
  if (matches.length > 1) {
    throw new Error(
      `Several bots are named "${key}" (${matches.map((bot) => bot.id).join(", ")}). Use the bot id instead.`,
    );
  }
  return matches[0]!;
}

function requireNoPositionals(parsed: ParsedArgs, command: string): void {
  if (parsed.positional.length > 0) throw new Error(`Unexpected arguments for ${command}\n${USAGE}`);
}

function parseNeedsYouKind(value: string): (typeof BOT_KINDS)[number] {
  if ((BOT_KINDS as readonly string[]).includes(value)) return value as (typeof BOT_KINDS)[number];
  throw new Error(`Kind must be one of: ${BOT_KINDS.join(", ")}`);
}

function parseNeedsStatus(value: string): (typeof NEEDS_STATUSES)[number] {
  if ((NEEDS_STATUSES as readonly string[]).includes(value)) return value as (typeof NEEDS_STATUSES)[number];
  throw new Error(`Status must be one of: ${NEEDS_STATUSES.join(", ")}`);
}

function parseResolveStatus(value: string): (typeof RESOLVE_STATUSES)[number] {
  if ((RESOLVE_STATUSES as readonly string[]).includes(value)) return value as (typeof RESOLVE_STATUSES)[number];
  throw new Error(`Status must be one of: ${RESOLVE_STATUSES.join(", ")}`);
}

export function registerBotModeCli(bb: BbPluginApi, service: BotModeService): void {
  async function runList(parsed: ParsedArgs): Promise<string> {
    requireNoPositionals(parsed, "list");
    const value = await service.listBotsWithConversations();
    if (parsed.json) {
      return JSON.stringify({ bots: value.bots, total: value.bots.length });
    }
    const lines = [
      "BOT ID (MESSAGE TARGET)\tNAME\tROLE\tCHIEF\tARCHIVED\tMAIN CONVERSATION\tCONVERSATIONS",
      ...value.bots.map((bot) => {
        const conversations =
          bot.conversations.length === 0
            ? "No conversations"
            : bot.conversations
                .map(
                  (conversation) =>
                    `${conversation.threadId}${conversation.isMain ? " [main]" : ""}${conversation.busy ? " [busy]" : ""}`,
                )
                .join(", ");
        return [
          bot.id,
          printable(bot.name),
          printable(bot.role) || "—",
          bot.isChief ? "yes" : "no",
          bot.archived ? "yes" : "no",
          bot.mainThreadId ?? "No main conversation",
          conversations,
        ].join("\t");
      }),
      `${value.bots.length} shown.`,
      'Message: bb bot-mode message <bot-id> "Your message"',
    ];
    return lines.join("\n");
  }

  async function runMessage(argv: string[], parsed: ParsedArgs, ctx: PluginCliContext): Promise<string> {
    if (parsed.positional.length !== 2) {
      throw new Error(`Supply one bot and one quoted message\n${USAGE}`);
    }
    const [selector, raw] = parsed.positional as [string, string];
    const message = raw.trim();
    if (!message || message.length > MESSAGE_MAX_CHARS) {
      throw new Error(`Message must contain 1-${MESSAGE_MAX_CHARS} characters`);
    }
    ctx.signal?.throwIfAborted();
    const result = await service.sendBotMessage({
      recipient: selector,
      message,
      threadId: parsed.values.get("--thread"),
      fromThreadId: ctx.threadId ?? null,
    });
    const receipt = {
      botId: result.botId,
      threadId: result.threadId,
      delivery: result.delivery,
      messageId: result.message.id,
      ...(result.delivery === "queued"
        ? { queuedMessageId: result.queuedMessageId, waitingOn: result.waitingOn }
        : {}),
    };
    if (parsed.json) return JSON.stringify(receipt);
    const bot = service.getBot(result.botId);
    return `${
      result.delivery === "queued" ? "Queued for" : "Sent to"
    } ${printable(bot.name)} (${bot.id}), conversation ${result.threadId}. This confirms delivery acceptance, not a reply.`;
  }

  async function runNeedsYou(argv: string[], ctx: PluginCliContext): Promise<string> {
    if (!argv.length || argv[0] === "--help" || argv[0] === "help") return USAGE;
    const subcommand = argv[0];
    if (subcommand !== "list" && subcommand !== "add" && subcommand !== "resolve") {
      throw new Error(`Unknown needs-you command: ${subcommand}\n${USAGE}`);
    }
    if (subcommand === "list") {
      const parsed = parseOptions(argv.slice(1), { values: ["--status"] });
      if (parsed.help) return USAGE;
      requireNoPositionals(parsed, "needs-you list");
      const statusValue = parsed.values.get("--status");
      const status = statusValue === undefined ? undefined : parseNeedsStatus(statusValue);
      const items = service.listNeeds(status);
      if (parsed.json) {
        return JSON.stringify({ items, total: items.length, openCount: service.listNeeds("open").length });
      }
      if (items.length === 0) return "No needs-you items.";
      return [
        "ID\tKIND\tSTATUS\tBOT\tTHREAD\tTITLE\tDETAIL",
        ...items.map((item) => {
          const bot = item.botId ? service.listBots().find((candidate) => candidate.id === item.botId) : undefined;
          return [
            item.id,
            item.kind,
            item.status,
            bot ? `${printable(bot.name)} (${bot.id})` : item.botId ?? "—",
            item.threadId ?? "—",
            printable(item.title),
            printable(item.detail).replace(/\t/g, " "),
          ].join("\t");
        }),
        `${items.length} shown.`,
      ].join("\n");
    }
    if (subcommand === "add") {
      const parsed = parseOptions(argv.slice(1), {
        values: ["--detail", "--bot", "--thread"],
      });
      if (parsed.help) return USAGE;
      if (parsed.positional.length !== 2) {
        throw new Error(
          `Supply a kind and a quoted title: bb bot-mode needs-you add <approval|decision|blocked|review> <title>\n${USAGE}`,
        );
      }
      const [kindRaw, titleRaw] = parsed.positional as [string, string];
      const kind = parseNeedsYouKind(kindRaw);
      const title = titleRaw.trim();
      if (title.length < 1 || title.length > 200) throw new Error("Title must contain 1-200 characters");
      const detail = parsed.values.get("--detail") ?? "";
      if (detail.length > 8000) throw new Error("Detail must contain at most 8000 characters");
      const threadId = parsed.values.get("--thread") ?? ctx.threadId ?? undefined;
      let botId: string | undefined;
      const botSelector = parsed.values.get("--bot");
      if (botSelector !== undefined) {
        botId = resolveBotBySelector(service, botSelector).id;
      } else if (ctx.threadId) {
        const sender = await service.senderFromThread(ctx.threadId);
        botId = sender?.id;
      }
      const item = service.addNeed({ botId, threadId, kind, title, detail });
      if (parsed.json) return JSON.stringify({ item });
      return `Added ${item.kind} needs-you item ${item.id}: ${printable(item.title)}`;
    }
    const parsed = parseOptions(argv.slice(1), { values: ["--status"] });
    if (parsed.help) return USAGE;
    if (parsed.positional.length !== 1) {
      throw new Error(`Supply one needs-you item id\n${USAGE}`);
    }
    const id = parsed.positional[0]!;
    const status = parseResolveStatus(parsed.values.get("--status") ?? "resolved");
    const result = service.resolveNeed(id, status);
    if (parsed.json) return JSON.stringify(result);
    return `${result.item.status === "resolved" ? "Resolved" : "Dismissed"} needs-you item ${result.item.id}: ${printable(result.item.title)}`;
  }

  async function runBind(parsed: ParsedArgs): Promise<string> {
    if (parsed.positional.length !== 2) {
      throw new Error(`Supply a thread id and a bot id or exact name\n${USAGE}`);
    }
    const [threadId, selector] = parsed.positional as [string, string];
    const bot = resolveBotBySelector(service, selector);
    const binding = service.bindThread({
      threadId,
      botId: bot.id,
      isMain: parsed.flags.has("--main") ? true : undefined,
    });
    if (parsed.json) return JSON.stringify({ binding });
    return `Bound conversation ${binding.threadId} to ${printable(bot.name)} (${bot.id})${binding.isMain ? " as main" : ""}.`;
  }

  bb.cli.register({
    name: "bot-mode",
    summary: "Manage Bot Mode bots, conversations, needs-you items, and bot-to-bot messages",
    commands: [
      { name: "list", summary: "List bots and their bound conversations", usage: "bb bot-mode list [--json]" },
      {
        name: "message",
        summary: "Send an asynchronous framed bot-to-bot message",
        usage: "bb bot-mode message <bot-id-or-name> <message> [--thread <threadId>] [--json]",
      },
      {
        name: "needs-you",
        summary: "List, add, or resolve needs-you items",
        usage: "bb bot-mode needs-you list|add|resolve ...",
      },
      {
        name: "bind",
        summary: "Bind a BB thread to a bot",
        usage: "bb bot-mode bind <threadId> <bot-id-or-name> [--main] [--json]",
      },
    ],
    async run(argv, ctx) {
      try {
        if (!argv.length || argv[0] === "--help" || argv[0] === "help") {
          return { exitCode: 0, stdout: USAGE };
        }
        const command = argv[0];
        if (command === "list") {
          const parsed = parseOptions(argv.slice(1));
          if (parsed.help) return { exitCode: 0, stdout: USAGE };
          return { exitCode: 0, stdout: await runList(parsed) };
        }
        if (command === "message") {
          const parsed = parseOptions(argv.slice(1), { values: ["--thread"] });
          if (parsed.help) return { exitCode: 0, stdout: USAGE };
          return { exitCode: 0, stdout: await runMessage(argv.slice(1), parsed, ctx) };
        }
        if (command === "needs-you") {
          return { exitCode: 0, stdout: await runNeedsYou(argv.slice(1), ctx) };
        }
        if (command === "bind") {
          const parsed = parseOptions(argv.slice(1), { flags: ["--main"] });
          if (parsed.help) return { exitCode: 0, stdout: USAGE };
          return { exitCode: 0, stdout: await runBind(parsed) };
        }
        throw new Error(`Unknown command: ${command}\n${USAGE}`);
      } catch (error) {
        return { exitCode: 1, stderr: errorMessage(error) };
      }
    },
  });
}

// Referenced in help text examples; kept for callers that print exact command quoting.
export { shellQuote };
