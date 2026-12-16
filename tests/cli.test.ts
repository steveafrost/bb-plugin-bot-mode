import { afterEach, describe, expect, it } from "vitest";
import type { BotMessage, BotModeSnapshot, NeedsYouItem } from "../contract";
import { backend, disposeBackends } from "./fixture";

afterEach(disposeBackends);

async function setup() {
  const app = await backend();
  const chief = ((await app.rpc("snapshot", null)) as BotModeSnapshot).bots[0]!;
  const worker = await app.createBot({ name: "Worker", role: "Builder" });
  const other = await app.createBot({ name: "Other", role: "Reviewer" });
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

describe("bb bot-mode CLI", () => {
  it("lists bots as table or machine-readable JSON", async () => {
    const { app, chief, worker } = await setup();
    app.running.add("worker-main");

    const json = await app.cli(["list", "--json"]);
    expect(json.exitCode).toBe(0);
    expect(json.stderr).toBe("");
    const parsed = JSON.parse(json.stdout) as {
      bots: Array<{ id: string; name: string; mainThreadId: string | null; conversations: Array<{ threadId: string; busy: boolean }> }>;
      total: number;
    };
    expect(parsed.total).toBe(3);
    expect(parsed.bots.map((bot) => bot.name)).toEqual([chief.name, "Worker", "Other"]);
    const listedWorker = parsed.bots.find((bot) => bot.id === worker.id)!;
    expect(listedWorker.mainThreadId).toBe("worker-main");
    expect(listedWorker.conversations.find((item) => item.threadId === "worker-main")?.busy).toBe(true);

    const table = await app.cli(["list"]);
    expect(table.exitCode).toBe(0);
    expect(table.stdout).toContain("BOT ID (MESSAGE TARGET)\tNAME\tROLE\tCHIEF\tARCHIVED\tMAIN CONVERSATION\tCONVERSATIONS");
    expect(table.stdout).toContain(`${worker.id}\tWorker\tBuilder\tno\tno\tworker-main\tworker-main [main] [busy], worker-second`);
    expect(table.stdout).toContain("3 shown.");
    expect(table.stdout).toContain("Message: bb bot-mode message <bot-id>");

    const help = await app.cli(["list", "--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("bb bot-mode message <bot-id-or-name> <message>");
  });

  it("sends framed messages by name or id with an inferred sender and optional thread", async () => {
    const { app, chief, worker } = await setup();
    const byName = await app.cli(["message", "Worker", "What is your status?", "--json"], { threadId: "chief-main" });
    expect(byName.exitCode).toBe(0);
    const receipt = JSON.parse(byName.stdout) as {
      botId: string;
      threadId: string;
      delivery: string;
      messageId: string;
    };
    expect(receipt).toMatchObject({ botId: worker.id, threadId: "worker-main", delivery: "sent" });
    expect(app.sends).toHaveLength(1);
    const first = app.sends[0] as { threadId: string; senderThreadId: string; input: Array<{ text: string }> };
    expect(first.threadId).toBe("worker-main");
    expect(first.senderThreadId).toBe("chief-main");
    expect(first.input[0]!.text).toContain(`Bot-to-bot message from bot "Chief of Staff" (bot ID: ${chief.id})`);
    expect(first.input[0]!.text).toContain("What is your status?");

    const text = await app.cli(["message", "Worker", "Check the second thread.", "--thread", "worker-second"], {
      threadId: "chief-main",
    });
    expect(text.exitCode).toBe(0);
    expect(text.stdout).toContain(`Sent to Worker (${worker.id}), conversation worker-second.`);
    expect(text.stdout).toContain("This confirms delivery acceptance, not a reply.");
    expect(app.sends[1]!.threadId).toBe("worker-second");

    // From an unbound CLI invocation, the caller is identified as unidentified rather than impersonating a bot.
    const unbound = await app.cli(["message", worker.id, "No sender context.", "--json"]);
    expect(unbound.exitCode).toBe(0);
    const third = app.sends[2] as { senderThreadId?: string; input: Array<{ text: string }> };
    expect(third.senderThreadId).toBeUndefined();
    expect(third.input[0]!.text).toContain("unidentified CLI caller");
    expect(third.input[0]!.text).toContain("not your user typing in this conversation");
  });

  it("reports queued and failed CLI deliveries clearly", async () => {
    const { app, worker } = await setup();
    app.setNextDelivery("queued");
    const queued = await app.cli(["message", "Worker", "Queue this please.", "--json"], { threadId: "chief-main" });
    expect(queued.exitCode).toBe(0);
    const queuedReceipt = JSON.parse(queued.stdout) as {
      delivery: string;
      queuedMessageId: string;
      waitingOn: unknown;
    };
    expect(queuedReceipt).toMatchObject({ delivery: "queued", queuedMessageId: "queued-1", waitingOn: { kind: "turn" } });
    const queuedText = await app.cli(["message", worker.id, "Queue again."], { threadId: "chief-main" });
    expect(queuedText.exitCode).toBe(0);
    expect(queuedText.stdout).toContain("Queued for Worker");

    app.setNextDelivery("sent");
    app.setFailSend(true);
    const failed = await app.cli(["message", "Worker", "This fails."], { threadId: "chief-main" });
    expect(failed.exitCode).toBe(1);
    expect(failed.stdout).toBe("");
    expect(failed.stderr).toMatch(/Failed to deliver message to Worker .*host rejected send/);
    const log = (await app.rpc("messages.list", { limit: 10 })) as BotMessage[];
    expect(log[0]).toMatchObject({ status: "failed", body: "This fails." });
  });

  it("validates CLI message arguments and errors without faking success", async () => {
    const { app } = await setup();
    const cases: Array<{ argv: string[]; pattern: RegExp }> = [
      { argv: ["message"], pattern: /Supply one bot and one quoted message/ },
      { argv: ["message", "Worker"], pattern: /Supply one bot and one quoted message/ },
      { argv: ["message", "Worker", "hi", "--thread"], pattern: /Missing value for --thread/ },
      { argv: ["message", "Worker", "hi", "--from", "other"], pattern: /Unknown option: --from/ },
      { argv: ["message", "Worker", "hi", "--thread", "a", "--thread", "b"], pattern: /Repeated option: --thread/ },
      { argv: ["message", "Nobody", "hi"], pattern: /Bot not found: "Nobody"/ },
      { argv: ["message", "Worker", "   "], pattern: /Message must contain 1-12000 characters/ },
      { argv: ["message", "Worker", "x".repeat(12001)], pattern: /Message must contain 1-12000 characters/ },
      { argv: ["unknown"], pattern: /Unknown command: unknown/ },
      { argv: ["message", "Worker", "hi", "--json", "extra"], pattern: /Supply one bot and one quoted message/ },
    ];
    for (const item of cases) {
      const result = await app.cli(item.argv, { threadId: "chief-main" });
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toMatch(item.pattern);
    }
    expect(app.sends).toHaveLength(0);
  });

  it("manages needs-you items through add, list, and resolve", async () => {
    const { app, worker } = await setup();
    const added = await app.cli(
      ["needs-you", "add", "decision", "Choose deployment target", "--detail", "Staging or production?", "--bot", "Worker", "--thread", "worker-main", "--json"],
    );
    expect(added.exitCode).toBe(0);
    const item = (JSON.parse(added.stdout) as { item: NeedsYouItem }).item;
    expect(item).toMatchObject({
      botId: worker.id,
      threadId: "worker-main",
      kind: "decision",
      title: "Choose deployment target",
      detail: "Staging or production?",
      status: "open",
    });

    const fromThread = await app.cli(["needs-you", "add", "review", "Review my draft", "--json"], { threadId: "worker-main" });
    expect(fromThread.exitCode).toBe(0);
    const second = (JSON.parse(fromThread.stdout) as { item: NeedsYouItem }).item;
    expect(second).toMatchObject({ botId: worker.id, threadId: "worker-main", detail: "", status: "open" });

    const openJson = await app.cli(["needs-you", "list", "--status", "open", "--json"]);
    expect(openJson.exitCode).toBe(0);
    const listed = JSON.parse(openJson.stdout) as { items: NeedsYouItem[]; total: number; openCount: number };
    expect(listed.total).toBe(2);
    expect(listed.openCount).toBe(2);
    expect(listed.items.map((entry) => entry.id)).toContain(item.id);

    const table = await app.cli(["needs-you", "list"]);
    expect(table.exitCode).toBe(0);
    expect(table.stdout).toContain("ID\tKIND\tSTATUS\tBOT\tTHREAD\tTITLE\tDETAIL");
    expect(table.stdout).toContain(`Worker (${worker.id})\tworker-main\tChoose deployment target\tStaging or production?`);
    expect(table.stdout).toContain("2 shown.");

    const resolved = await app.cli(["needs-you", "resolve", item.id, "--status", "resolved", "--json"]);
    expect(resolved.exitCode).toBe(0);
    expect(JSON.parse(resolved.stdout)).toMatchObject({ item: { id: item.id, status: "resolved" } });
    const text = await app.cli(["needs-you", "resolve", second.id, "--status", "dismissed"]);
    expect(text.exitCode).toBe(0);
    expect(text.stdout).toContain(`Dismissed needs-you item ${second.id}: Review my draft`);

    const empty = await app.cli(["needs-you", "list", "--status", "open"]);
    expect(empty.exitCode).toBe(0);
    expect(empty.stdout).toBe("No needs-you items.");

    const help = await app.cli(["needs-you"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("bb bot-mode needs-you list");
    expect(help.stdout).toContain("bb bot-mode needs-you resolve <id>");
  });

  it("validates needs-you CLI arguments", async () => {
    const { app } = await setup();
    const cases: Array<{ argv: string[]; pattern: RegExp }> = [
      { argv: ["needs-you", "wat"], pattern: /Unknown needs-you command: wat/ },
      { argv: ["needs-you", "add"], pattern: /Supply a kind and a quoted title/ },
      { argv: ["needs-you", "add", "nope", "Title"], pattern: /Kind must be one of: approval, decision, blocked, review/ },
      { argv: ["needs-you", "add", "decision", "Title", "--bot", "Nobody"], pattern: /Bot not found: "Nobody"/ },
      { argv: ["needs-you", "add", "decision", "Title", "--detail"], pattern: /Missing value for --detail/ },
      { argv: ["needs-you", "list", "--status", "nope"], pattern: /Status must be one of: open, resolved, dismissed/ },
      { argv: ["needs-you", "resolve"], pattern: /Supply one needs-you item id/ },
      { argv: ["needs-you", "resolve", "need_missing"], pattern: /Needs-you item not found: need_missing/ },
      { argv: ["needs-you", "resolve", "need_missing", "--status", "open"], pattern: /Status must be one of: resolved, dismissed/ },
    ];
    for (const item of cases) {
      const result = await app.cli(item.argv);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toMatch(item.pattern);
    }
  });

  it("binds a thread to a bot by name or id, optionally as main", async () => {
    const { app, other } = await setup();
    const bound = await app.cli(["bind", "new-thread", "Other", "--main", "--json"]);
    expect(bound.exitCode).toBe(0);
    expect(JSON.parse(bound.stdout)).toEqual({
      binding: { threadId: "new-thread", botId: other.id, isMain: true },
    });
    const snapshot = (await app.rpc("snapshot", null)) as BotModeSnapshot;
    expect(snapshot.bindings).toContainEqual({ threadId: "new-thread", botId: other.id, isMain: true });
    expect(snapshot.bindings.find((binding) => binding.threadId === "other-main")).toMatchObject({ isMain: false });

    const text = await app.cli(["bind", "another-thread", other.id]);
    expect(text.exitCode).toBe(0);
    expect(text.stdout).toContain(`Bound conversation another-thread to Other (${other.id}).`);

    const bad = await app.cli(["bind", "t", "Nobody"]);
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr).toMatch(/Bot not found: "Nobody"/);
    const missing = await app.cli(["bind", "t"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toMatch(/Supply a thread id and a bot id or exact name/);
  });

  it("shows top-level help", async () => {
    const { app } = await setup();
    const top = await app.cli([]);
    expect(top.exitCode).toBe(0);
    expect(top.stdout).toContain("bb bot-mode list [--json]");
    expect(top.stdout).toContain("never user approval");
    const help = await app.cli(["help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("bb bot-mode bind <threadId>");
  });
});
