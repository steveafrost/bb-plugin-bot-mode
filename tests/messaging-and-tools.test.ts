import { afterEach, describe, expect, it } from "vitest";
import type { BotMessage, BotModeSnapshot, NeedsYouItem, Review } from "../contract";
import { BOT_MODE_TOOL_NAMES } from "../lib/bot-instructions";
import { backend, disposeBackends } from "./fixture";

afterEach(disposeBackends);

async function setup() {
  const app = await backend();
  const snapshot = (await app.rpc("snapshot", null)) as BotModeSnapshot;
  const chief = snapshot.bots[0]!;
  const worker = await app.createBot({ name: "Worker", role: "Builder", instructions: "Build carefully." });
  const other = await app.createBot({ name: "Other", role: "Reviewer", instructions: "Check everything." });
  app.addThread("worker-main");
  app.addThread("worker-second");
  app.addThread("chief-main");
  app.addThread("other-main");
  await app.bind("worker-main", worker.id, true);
  await app.bind("worker-second", worker.id, false);
  await app.bind("chief-main", chief.id, true);
  await app.bind("other-main", other.id, true);
  return { app, chief, worker, other };
}

function parseToolResult(result: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["app"]["tool"]>>): unknown {
  if (typeof result !== "string") throw new Error(`Expected a string tool result, got ${JSON.stringify(result)}`);
  return JSON.parse(result);
}

describe("bot tools: list, message, needs-you", () => {
  it("lists bots with conversations, main flags, and busy status", async () => {
    const { app, chief, worker, other } = await setup();
    app.running.add("worker-main");
    app.addThread("other-active", { status: "active" });
    await app.bind("other-active", other.id);

    const raw = await app.tool(BOT_MODE_TOOL_NAMES.listBots, {}, { threadId: "chief-main" });
    const parsed = parseToolResult(raw) as {
      bots: Array<{
        id: string;
        name: string;
        role: string;
        isChief: boolean;
        mainThreadId: string | null;
        conversations: Array<{ threadId: string; isMain: boolean; busy: boolean; status: string | null }>;
      }>;
    };
    const listedChief = parsed.bots.find((bot) => bot.id === chief.id)!;
    expect(listedChief.isChief).toBe(true);
    expect(listedChief.mainThreadId).toBe("chief-main");
    const listedWorker = parsed.bots.find((bot) => bot.id === worker.id)!;
    expect(listedWorker).toMatchObject({ name: "Worker", role: "Builder", mainThreadId: "worker-main" });
    expect(listedWorker.conversations.find((item) => item.threadId === "worker-main")).toMatchObject({
      isMain: true,
      busy: true,
      status: "idle",
    });
    expect(listedWorker.conversations.find((item) => item.threadId === "worker-second")).toMatchObject({
      isMain: false,
      busy: false,
    });
    const listedOther = parsed.bots.find((bot) => bot.id === other.id)!;
    expect(listedOther.conversations.find((item) => item.threadId === "other-active")).toMatchObject({
      busy: true,
      status: "active",
    });

    await expect(app.tool(BOT_MODE_TOOL_NAMES.listBots, {}, { threadId: "unbound-thread" })).rejects.toThrow(
      "This conversation is not bound to a bot. Bot Mode tools are available only in bot conversations.",
    );
  });

  it("delivers framed bot-to-bot messages to the recipient main or specified conversation and logs them", async () => {
    const { app, chief, worker } = await setup();
    const result = parseToolResult(
      await app.tool(
        BOT_MODE_TOOL_NAMES.message,
        { recipient: worker.id, message: "Please report your current status." },
        { threadId: "chief-main" },
      ),
    ) as { message: BotMessage; botId: string; threadId: string; delivery: string };
    expect(result).toMatchObject({ botId: worker.id, threadId: "worker-main", delivery: "sent" });
    expect(result.message).toMatchObject({
      fromBotId: chief.id,
      toBotId: worker.id,
      fromThreadId: "chief-main",
      toThreadId: "worker-main",
      kind: "message",
      body: "Please report your current status.",
      status: "sent",
    });

    expect(app.sends).toHaveLength(1);
    const sent = app.sends[0] as {
      threadId: string;
      mode: string;
      senderThreadId: string;
      input: Array<{ type: string; text: string }>;
    };
    expect(sent.threadId).toBe("worker-main");
    expect(sent.mode).toBe("queue-if-active");
    expect(sent.senderThreadId).toBe("chief-main");
    const framed = sent.input[0]!.text;
    expect(framed).toContain(`Bot-to-bot message from bot "Chief of Staff" (bot ID: ${chief.id})`);
    expect(framed).toContain("not your user typing in this conversation");
    expect(framed).toContain("not user approval");
    expect(framed).toContain("Please report your current status.");
    expect(framed).toContain("- Sender conversation/thread id: chief-main");
    expect(framed).toContain("Reply to the sender conversation with the bot_mode_message tool");
    expect(framed).toContain(`recipient ${JSON.stringify(chief.id)}`);
    expect(framed).toContain("Do not send an acknowledgement-only reply");

    const log = (await app.rpc("messages.list", { limit: 10 })) as BotMessage[];
    expect(log[0]).toMatchObject({ id: result.message.id, status: "sent", body: "Please report your current status." });

    // Exact bot name works and an explicit recipient thread overrides main.
    const named = parseToolResult(
      await app.tool(
        BOT_MODE_TOOL_NAMES.message,
        { recipient: "Worker", message: "Also check the second conversation.", threadId: "worker-second" },
        { threadId: "chief-main" },
      ),
    ) as { threadId: string; delivery: string };
    expect(named).toMatchObject({ threadId: "worker-second", delivery: "sent" });
    expect(app.sends[1]!.threadId).toBe("worker-second");
  });

  it("queues when the recipient is busy and surfaces delivery results honestly", async () => {
    const { app, worker, other } = await setup();
    app.setNextDelivery("queued");
    const queued = parseToolResult(
      await app.tool(
        BOT_MODE_TOOL_NAMES.message,
        { recipient: "Other", message: "Please review the draft." },
        { threadId: "worker-main" },
      ),
    ) as { delivery: string; queuedMessageId: string; waitingOn: unknown };
    expect(queued.delivery).toBe("queued");
    expect(queued.queuedMessageId).toBe("queued-1");
    expect(queued.waitingOn).toEqual({ kind: "turn" });
    const queuedLog = (await app.rpc("messages.list", { limit: 10 })) as BotMessage[];
    expect(queuedLog[0]).toMatchObject({ toBotId: other.id, status: "queued" });

    app.setNextDelivery("sent");
    app.setFailSend(true);
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: worker.id, message: "Will this arrive?" }, { threadId: "other-main" }),
    ).rejects.toThrow(/Failed to deliver message to Worker .*host rejected send/);
    const afterFailure = (await app.rpc("messages.list", { limit: 10 })) as BotMessage[];
    expect(afterFailure[0]).toMatchObject({ toBotId: worker.id, status: "failed", body: "Will this arrive?" });

    app.setFailSend(false);
    const retried = parseToolResult(
      await app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: worker.id, message: "Retry works." }, { threadId: "other-main" }),
    ) as { delivery: string; message: { status: string } };
    expect(retried.delivery).toBe("sent");
    expect(retried.message.status).toBe("sent");
  });

  it("rejects bad recipients, wrong conversation ownership, self-messaging, and invalid input", async () => {
    const { app, worker, other } = await setup();
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: "Nobody", message: "hello" }, { threadId: "worker-main" }),
    ).rejects.toThrow('Bot not found: "Nobody"');
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: other.id, message: "hello", threadId: "chief-main" }, { threadId: "worker-main" }),
    ).rejects.toThrow(`Conversation chief-main does not belong to bot Other (${other.id}).`);
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: worker.id, message: "hello", threadId: "worker-main" }, { threadId: "worker-main" }),
    ).rejects.toThrow("Cannot message the current conversation");
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: worker.id, message: "" }, { threadId: "chief-main" }),
    ).rejects.toThrow(/arguments are invalid/);
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: worker.id, message: "   " }, { threadId: "chief-main" }),
    ).rejects.toThrow(/arguments are invalid/);

    const duplicateA = await app.createBot({ name: "Duplicate" });
    const duplicateB = await app.createBot({ name: "Duplicate" });
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: "Duplicate", message: "hello" }, { threadId: "worker-main" }),
    ).rejects.toThrow(`Multiple bots are named "Duplicate" (${duplicateA.id}, ${duplicateB.id})`);

    app.addThread("archived-thread");
    await app.bind("archived-thread", duplicateA.id);
    // Archived recipients are refused before delivery.
    await app.rpc("bots.update", { botId: duplicateA.id, archived: true });
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.message, { recipient: duplicateA.id, message: "hello" }, { threadId: "worker-main" }),
    ).rejects.toThrow(`Bot "Duplicate" is archived and cannot receive messages.`);
    expect(app.sends).toHaveLength(0);
  });

  it("lets any bot raise needs-you items and only the chief resolve them", async () => {
    const { app, chief, worker } = await setup();
    const added = parseToolResult(
      await app.tool(
        BOT_MODE_TOOL_NAMES.needsYou,
        { kind: "decision", title: "Choose deployment target", detail: "Staging or production?" },
        { threadId: "worker-main" },
      ),
    ) as NeedsYouItem;
    expect(added).toMatchObject({
      botId: worker.id,
      threadId: "worker-main",
      kind: "decision",
      title: "Choose deployment target",
      detail: "Staging or production?",
      status: "open",
    });
    expect(((await app.rpc("snapshot", null)) as BotModeSnapshot).needsYouOpenCount).toBe(1);

    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.resolveNeedsYou, { id: added.id, status: "resolved" }, { threadId: "worker-main" }),
    ).rejects.toThrow(`${BOT_MODE_TOOL_NAMES.resolveNeedsYou} is available only to the Chief of Staff bot.`);

    const resolved = parseToolResult(
      await app.tool(
        BOT_MODE_TOOL_NAMES.resolveNeedsYou,
        { id: added.id, status: "resolved" },
        { threadId: "chief-main" },
      ),
    ) as { item: NeedsYouItem };
    expect(resolved.item).toMatchObject({ id: added.id, status: "resolved" });
    expect(resolved.item.resolvedAt).toBeGreaterThan(0);
    expect(chief.isChief).toBe(true);
    expect(((await app.rpc("snapshot", null)) as BotModeSnapshot).needsYouOpenCount).toBe(0);

    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.needsYou, { kind: "blocked", title: "No context" }, { threadId: "unbound" }),
    ).rejects.toThrow("This conversation is not bound to a bot");
  });
});

describe("chief tools: read thread, review, resolve", () => {
  it("reads a bounded recent timeline and output tail for the chief only", async () => {
    const { app } = await setup();
    const longUserText = "u".repeat(2500);
    const longOutput = `${"o".repeat(4500)}TAIL`;
    app.timelineRows.set("worker-main", [
      {
        kind: "turn",
        id: "turn-1",
        status: "completed",
        summaryCount: 2,
        createdAt: 5,
        children: [
          { kind: "conversation", id: "row-1", role: "user", text: longUserText, createdAt: 6 },
          { kind: "conversation", id: "row-2", role: "assistant", text: "Assistant reply", senderThreadId: "chief-main", createdAt: 7 },
        ],
      },
      { kind: "system", id: "row-3", title: "Turn complete", detail: "d".repeat(1200), status: "ok", systemKind: "status", createdAt: 8 },
    ]);
    app.outputs.set("worker-main", longOutput);

    const result = parseToolResult(
      await app.tool(BOT_MODE_TOOL_NAMES.readThread, { threadId: "worker-main", limit: 10 }, { threadId: "chief-main" }),
    ) as {
      thread: { id: string; title: string; status: string; projectId: string };
      limit: number;
      rowCount: number;
      rows: Array<Record<string, unknown>>;
      output: string;
      outputTruncated: boolean;
    };
    expect(result.thread).toMatchObject({ id: "worker-main", title: "Thread worker-main", status: "idle", projectId: "personal" });
    expect(result.limit).toBe(10);
    expect(result.rowCount).toBe(3);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({ kind: "conversation", role: "user", createdAt: 6 });
    expect((result.rows[0]!.text as string).length).toBe(2000);
    expect(result.rows[0]!.text as string).toMatch(/…$/);
    expect(result.rows[1]).toMatchObject({ kind: "conversation", role: "assistant", text: "Assistant reply", senderThreadId: "chief-main" });
    expect(result.rows[2]).toMatchObject({ kind: "system", title: "Turn complete", status: "ok" });
    expect((result.rows[2]!.detail as string).length).toBe(1000);
    expect(result.outputTruncated).toBe(true);
    expect(result.output).toHaveLength(4000);
    expect(result.output.endsWith("TAIL")).toBe(true);

    const limited = parseToolResult(
      await app.tool(BOT_MODE_TOOL_NAMES.readThread, { threadId: "worker-main", limit: 2 }, { threadId: "chief-main" }),
    ) as { rowCount: number; rows: Array<Record<string, unknown>> };
    expect(limited.rowCount).toBe(3);
    expect(limited.rows).toHaveLength(2);
    expect(limited.rows.map((row) => row.kind)).toEqual(["conversation", "system"]);

    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.readThread, { threadId: "worker-main" }, { threadId: "worker-main" }),
    ).rejects.toThrow(`${BOT_MODE_TOOL_NAMES.readThread} is available only to the Chief of Staff bot.`);
  });

  it("records reviews, optionally notifies the worker, and lists reviews by filters", async () => {
    const { app, chief, worker } = await setup();
    const recorded = parseToolResult(
      await app.tool(
        BOT_MODE_TOOL_NAMES.review,
        {
          workerBotId: worker.id,
          threadId: "worker-main",
          verdict: "needs-work",
          notes: "Add regression tests before calling this done.",
          notifyWorker: true,
        },
        { threadId: "chief-main" },
      ),
    ) as { review: Review; notification: { requested: boolean; notified: boolean; delivery?: string } };
    expect(recorded.review).toMatchObject({
      reviewerBotId: chief.id,
      workerBotId: worker.id,
      threadId: "worker-main",
      verdict: "needs-work",
      notes: "Add regression tests before calling this done.",
    });
    expect(recorded.review.id).toMatch(/^rev_[a-f0-9]+$/);
    expect(recorded.notification).toEqual({ requested: true, notified: true, delivery: "sent" });

    expect(app.sends).toHaveLength(1);
    const sent = app.sends[0] as { threadId: string; input: Array<{ text: string }> };
    expect(sent.threadId).toBe("worker-main");
    expect(sent.input[0]!.text).toContain(`Review notification from bot "Chief of Staff"`);
    expect(sent.input[0]!.text).toContain("Verdict: needs-work");
    expect(sent.input[0]!.text).toContain("Add regression tests before calling this done.");
    expect(sent.input[0]!.text).toContain("Do not send an acknowledgement-only reply");

    const log = (await app.rpc("messages.list", { limit: 10 })) as BotMessage[];
    expect(log[0]).toMatchObject({
      kind: "review",
      fromBotId: chief.id,
      toBotId: worker.id,
      fromThreadId: "chief-main",
      toThreadId: "worker-main",
      status: "sent",
    });

    const reviews = (await app.rpc("reviews.list", { workerBotId: worker.id })) as Review[];
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ id: recorded.review.id, verdict: "needs-work" });
    expect(await app.rpc("reviews.list", { threadId: "other-main" })).toEqual([]);

    // A second review without notification works without sending.
    const silent = parseToolResult(
      await app.tool(
        BOT_MODE_TOOL_NAMES.review,
        { workerBotId: worker.id, threadId: "worker-main", verdict: "pass" },
        { threadId: "chief-main" },
      ),
    ) as { review: Review; notification: { requested: boolean; notified: boolean } };
    expect(silent.review.verdict).toBe("pass");
    expect(silent.notification).toEqual({ requested: false, notified: false });
    expect(app.sends).toHaveLength(1);
    expect(await app.rpc("reviews.list", {})).toHaveLength(2);
  });

  it("reports notification failure as a tool error while keeping the review exported as recorded", async () => {
    const { app, worker } = await setup();
    app.setFailSend(true);
    const result = await app.tool(
      BOT_MODE_TOOL_NAMES.review,
      {
        workerBotId: worker.id,
        threadId: "worker-main",
        verdict: "blocked",
        notes: "Cannot verify build.",
        notifyWorker: true,
      },
      { threadId: "chief-main" },
    );
    expect(typeof result).not.toBe("string");
    if (typeof result === "string") throw new Error("expected error result");
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ type: "text" });
    const text = result.content[0]!.type === "text" ? result.content[0]!.text : "";
    expect(text).toContain("was recorded, but notifying the worker failed");
    expect(text).toContain("host rejected send");

    const reviews = (await app.rpc("reviews.list", { workerBotId: worker.id })) as Review[];
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ verdict: "blocked", notes: "Cannot verify build." });
    const log = (await app.rpc("messages.list", { limit: 10 })) as BotMessage[];
    expect(log[0]).toMatchObject({ kind: "review", status: "failed" });

    // The RPC path returns the structured failure notification instead of throwing away the review.
    const rpcResult = (await app.rpc("reviews.record", {
      workerBotId: worker.id,
      threadId: "worker-main",
      verdict: "blocked",
      notes: "Still blocked.",
      notifyWorker: true,
    })) as { review: Review; notification: { requested: boolean; notified: boolean; error?: string } };
    expect(rpcResult.review.verdict).toBe("blocked");
    expect(rpcResult.notification.requested).toBe(true);
    expect(rpcResult.notification.notified).toBe(false);
    expect(rpcResult.notification.error).toContain("host rejected send");
  });

  it("validates review ownership, worker existence, and chief-only access", async () => {
    const { app, worker, chief } = await setup();
    await expect(
      app.tool(
        BOT_MODE_TOOL_NAMES.review,
        { workerBotId: worker.id, threadId: "chief-main", verdict: "pass" },
        { threadId: "chief-main" },
      ),
    ).rejects.toThrow(`Conversation chief-main belongs to ${chief.id}, not worker bot Worker (${worker.id}).`);
    await expect(
      app.tool(
        BOT_MODE_TOOL_NAMES.review,
        { workerBotId: "bot_missing", threadId: "worker-main", verdict: "pass" },
        { threadId: "chief-main" },
      ),
    ).rejects.toThrow("Bot not found: bot_missing");
    await expect(
      app.tool(
        BOT_MODE_TOOL_NAMES.review,
        { workerBotId: worker.id, threadId: "worker-main", verdict: "pass" },
        { threadId: "worker-main" },
      ),
    ).rejects.toThrow(`${BOT_MODE_TOOL_NAMES.review} is available only to the Chief of Staff bot.`);
    expect(await app.rpc("reviews.list", {})).toEqual([]);
    await app.bind("chief-main", worker.id);
    await expect(
      app.tool(BOT_MODE_TOOL_NAMES.review, { workerBotId: worker.id, threadId: "worker-main", verdict: "pass" }, { threadId: "worker-main" }),
    ).rejects.toThrow("is available only to the Chief of Staff bot");
  });
});


describe("conversation search", () => {
  it("searches bound conversations by title, bot and message history, including hidden threads", async () => {
    const { app, chief, worker } = await setup();
    app.timelineRows.set("worker-main", [
      {
        kind: "turn",
        id: "turn-1",
        status: "completed",
        summaryCount: 1,
        createdAt: 5,
        children: [
          {
            kind: "conversation",
            id: "row-1",
            role: "user",
            text: "Please check the quarterly budget.",
            createdAt: 6,
          },
        ],
      },
      {
        kind: "conversation",
        id: "row-2",
        role: "assistant",
        text: "The quarterly budget is approved.",
        createdAt: 7,
      },
    ]);
    app.timelineRows.set("chief-main", [
      {
        kind: "conversation",
        id: "row-3",
        role: "assistant",
        text: "Hiring notes were sent.",
        createdAt: 8,
      },
    ]);

    const results = (await app.rpc("threads.search", { query: "budget" })) as Array<{
      threadId: string;
      title: string;
      matches: Array<{ kind: string; text: string }>;
    }>;
    expect(results).toHaveLength(1);
    expect(results[0]!.threadId).toBe("worker-main");
    expect(results[0]!.matches[0]).toMatchObject({
      kind: "assistant",
      text: "The quarterly budget is approved.",
    });
    expect(results[0]!.matches[1]).toMatchObject({
      kind: "user",
      text: "Please check the quarterly budget.",
    });

    // Bot-name and title matches are included without message text.
    const byBot = (await app.rpc("threads.search", { query: worker.name })) as Array<{
      threadId: string;
      matches: Array<{ kind: string }>;
    }>;
    expect(byBot.map((item) => item.threadId).sort()).toEqual(["worker-main", "worker-second"]);
    expect(byBot[0]!.matches.some((match) => match.kind === "bot")).toBe(true);

    await expect(app.rpc("threads.search", { query: "x" })).rejects.toThrow();
    expect(chief.id).toBeTruthy();
  });
});
