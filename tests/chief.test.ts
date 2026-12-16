import { afterEach, describe, expect, it } from "vitest";
import type {
  ChiefHeldBackItem,
  ChiefLook,
  ChiefMadeOutput,
  ChiefState,
  ChiefTasks,
  NeedsYouItem,
} from "../contract";
import { createBotModeService } from "../lib/service";
import { createBotStore } from "../lib/store";
import { backend, disposeBackends } from "./fixture";

afterEach(disposeBackends);

function parseToolResult(result: unknown): unknown {
  if (typeof result !== "string") throw new Error(`Expected a string tool result, got ${JSON.stringify(result)}`);
  return JSON.parse(result);
}

async function setup() {
  const app = await backend();
  const snapshot = (await app.rpc("snapshot", null)) as { chiefId: string };
  const chiefId = snapshot.chiefId;
  app.addThread("thread-chief");
  await app.bind("thread-chief", chiefId, true);
  const worker = await app.createBot({ name: "Worker", role: "Does the work" });
  app.addThread("thread-worker");
  await app.bind("thread-worker", worker.id, true);
  return { app, chiefId, worker };
}

describe("Chief of Staff", () => {
  it("reports its default state and saves schedule, coverage, apps and instructions", async () => {
    const { app, chiefId, worker } = await setup();

    const initial = (await app.rpc("chief.state", null)) as ChiefState;
    expect(initial.botId).toBe(chiefId);
    expect(initial.paused).toBe(false);
    expect(initial.intervalHours).toBe(4);
    expect(initial.briefEnabled).toBe(true);
    expect(initial.briefHour).toBe(8);
    expect(initial.lastLookAt).toBeNull();
    expect(initial.nextLookAt).toBeNull();
    expect(initial.coverage).toEqual([{ botId: worker.id, covered: true, route: "direct" }]);
    expect(initial.apps).toEqual([]);
    expect(initial.instructionVersion).toBe(1);
    expect(initial.instructionVersions).toHaveLength(1);
    expect(initial.instructionVersions[0]!.note).toBe("Default");

    const paused = (await app.rpc("chief.schedule.set", {
      paused: true,
      intervalHours: 6,
      briefHour: 9,
      briefDays: "daily",
    })) as ChiefState;
    expect(paused.paused).toBe(true);
    expect(paused.intervalHours).toBe(6);
    expect(paused.briefHour).toBe(9);
    expect(paused.briefDays).toBe("daily");
    expect(paused.nextLookAt).toBeNull();
    const settings = (await app.rpc("settings.get", null)) as {
      checkinIntervalHours: number;
      briefHour: number;
      briefDays: string;
    };
    expect(settings.checkinIntervalHours).toBe(6);
    expect(settings.briefHour).toBe(9);
    expect(settings.briefDays).toBe("daily");

    const coverage = (await app.rpc("chief.coverage.set", {
      bots: [{ botId: worker.id, covered: true, route: "chief" }],
    })) as ChiefState;
    expect(coverage.coverage).toEqual([{ botId: worker.id, covered: true, route: "chief" }]);
    await expect(
      app.rpc("chief.coverage.set", { bots: [{ botId: chiefId, covered: true, route: "chief" }] }),
    ).rejects.toThrow("cannot report to itself");
    await expect(
      app.rpc("chief.apps.set", { apps: [{ appId: "app_missing", enabled: true }] }),
    ).rejects.toThrow("App not found");

    const saved = (await app.rpc("chief.instructions.save", {
      text: "Keep it short.",
      note: "Tighter",
    })) as ChiefState;
    expect(saved.instructionVersion).toBe(2);
    expect(saved.instructions).toBe("Keep it short.");
    expect(saved.instructionVersions).toHaveLength(2);
    expect(saved.instructionVersions[1]).toMatchObject({ version: 2, note: "Tighter" });

    const restored = (await app.rpc("chief.instructions.restore", { version: 1 })) as ChiefState;
    expect(restored.instructions).toBe(initial.instructions);
    expect(restored.instructionVersion).toBe(1);
    await expect(app.rpc("chief.instructions.restore", { version: 99 })).rejects.toThrow(
      "Instruction version not found",
    );

    const reset = (await app.rpc("chief.instructions.reset", null)) as ChiefState;
    expect(reset.instructions).toBe(initial.instructions);
    expect(reset.instructionVersion).toBe(3);
    expect(reset.instructionVersions[2]!.note).toBe("Reset to default");
  });

  it("holds back a reporting Bot's today item until it is raised", async () => {
    const { app, worker } = await setup();
    await app.rpc("chief.coverage.set", {
      bots: [{ botId: worker.id, covered: true, route: "chief" }],
    });

    const held = (await app.rpc("needsYou.add", {
      botId: worker.id,
      kind: "decision",
      title: "Pick a vendor",
      detail: "Two quotes are waiting.",
    })) as NeedsYouItem;
    expect(held.id).toMatch(/^held_/);
    expect(held.status).toBe("open");
    expect(await app.rpc("needsYou.list", { status: "open" })).toEqual([]);

    const heldBack = (await app.rpc("chief.heldBack.list", null)) as ChiefHeldBackItem[];
    expect(heldBack).toHaveLength(1);
    expect(heldBack[0]).toMatchObject({ id: held.id, botId: worker.id, raised: false, title: "Pick a vendor" });

    const raised = (await app.rpc("chief.heldBack.raise", { itemId: held.id })) as NeedsYouItem;
    expect(raised.id).toMatch(/^need_/);
    expect(raised.urgency).toBe("now");
    const open = (await app.rpc("needsYou.list", { status: "open" })) as NeedsYouItem[];
    expect(open.map((item) => item.id)).toEqual([raised.id]);
    expect(((await app.rpc("chief.heldBack.list", null)) as ChiefHeldBackItem[])[0]!.raised).toBe(true);
    // Raising again returns the same needs-you item.
    expect(((await app.rpc("chief.heldBack.raise", { itemId: held.id })) as NeedsYouItem).id).toBe(raised.id);

    // An immediate item always goes straight through, even on the chief route.
    const now = (await app.rpc("needsYou.add", {
      botId: worker.id,
      kind: "blocked",
      urgency: "now",
      title: "Deploy is stuck",
    })) as NeedsYouItem;
    expect(now.id).toMatch(/^need_/);
    expect(((await app.rpc("needsYou.list", { status: "open" })) as NeedsYouItem[]).length).toBe(2);

    // A held item can be resolved by the user before it is raised.
    const dismissed = (await app.rpc("needsYou.resolve", { id: held.id, status: "dismissed" })) as {
      item: NeedsYouItem;
    };
    expect(dismissed.item.status).toBe("dismissed");
  });

  it("builds the task and made lists for covered Bots", async () => {
    const { app, worker } = await setup();
    await app.needsYou({ botId: worker.id, title: "Later item" });
    await app.rpc("needsYou.add", {
      botId: worker.id,
      kind: "blocked",
      urgency: "now",
      title: "Urgent item",
    });
    const done = (await app.rpc("needsYou.add", {
      botId: worker.id,
      kind: "review",
      title: "Finished item",
    })) as NeedsYouItem;
    await app.rpc("needsYou.resolve", { id: done.id, status: "resolved" });

    const tasks = (await app.rpc("chief.tasks.list", null)) as ChiefTasks;
    expect(tasks.needsYou.map((item) => item.title)).toEqual(["Urgent item", "Later item"]);
    expect(tasks.beingHandled).toEqual([]);
    expect(tasks.doneToday.map((item) => item.title)).toEqual(["Finished item"]);

    const created = await app.tool(
      "bot_mode_artifact_create",
      {
        kind: "document",
        title: "Worker doc",
        content: { markdown: "# Report" },
      },
      { threadId: "thread-worker" },
    );
    expect((parseToolResult(created) as { ok: boolean }).ok).toBe(true);
    const made = (await app.rpc("chief.made.list", null)) as ChiefMadeOutput;
    expect(made.items).toHaveLength(1);
    expect(made.items[0]).toMatchObject({ title: "Worker doc", kind: "document", botId: worker.id, botName: "Worker" });

    await app.rpc("chief.coverage.set", {
      bots: [{ botId: worker.id, covered: false, route: "direct" }],
    });
    expect(((await app.rpc("chief.made.list", null)) as ChiefMadeOutput).items).toEqual([]);
    expect(((await app.rpc("chief.state", null)) as ChiefState).coverage[0]!.covered).toBe(false);
  });

  it("records a look on request and on the schedule, and skips when paused", async () => {
    const { app, worker } = await setup();
    await app.rpc("settings.update", { chiefBriefEnabled: false });

    const look = (await app.rpc("chief.lookNow", null)) as ChiefLook;
    expect(look.id).toMatch(/^look_/);
    expect(look.trigger).toBe("look-now");
    expect(look.finishedAt).not.toBeNull();
    expect(look.bots).toEqual([worker.id]);
    expect(app.sends).toHaveLength(1);
    const prompt = JSON.stringify(app.sends[0]);
    expect(prompt).toContain("Chief of Staff look (look-now)");
    expect(prompt).toContain("Worker");
    expect(prompt).toContain("Your instructions:");

    const state = (await app.rpc("chief.state", null)) as ChiefState;
    expect(state.lastLookAt).toBe(look.startedAt);
    expect(state.nextLookAt).toBe(look.startedAt + 4 * 3_600_000);
    expect(await app.rpc("chief.looks.list", null)).toHaveLength(1);

    const service = createBotModeService(app.bb, createBotStore(app.bb));
    const later = look.startedAt + 4 * 3_600_000 + 1000;
    await service.tickSchedules(later);
    const looks = (await app.rpc("chief.looks.list", null)) as ChiefLook[];
    expect(looks).toHaveLength(2);
    expect(looks[0]!.trigger).toBe("schedule");
    expect(app.sends).toHaveLength(2);

    await app.rpc("chief.schedule.set", { paused: true });
    await expect(app.rpc("chief.lookNow", null)).resolves.toMatchObject({ trigger: "look-now" });
    const pausedService = createBotModeService(app.bb, createBotStore(app.bb));
    await pausedService.tickSchedules(later + 8 * 3_600_000);
    const afterPause = (await app.rpc("chief.looks.list", null)) as ChiefLook[];
    expect(afterPause.filter((entry) => entry.trigger === "schedule")).toHaveLength(1);
  });

  it("lets a Bot read and change the setup with the manage tool", async () => {
    const { app, worker } = await setup();
    const ctx = { threadId: "thread-worker" };

    const read = parseToolResult(
      await app.tool("bot_mode_manage_chief_of_staff", { action: "get" }, ctx),
    ) as unknown as ChiefState;
    expect(read.botId).toBeTruthy();

    const covered = parseToolResult(
      await app.tool(
        "bot_mode_manage_chief_of_staff",
        { action: "set_coverage", bots: [{ botId: worker.id, covered: true, route: "chief" }] },
        ctx,
      ),
    ) as unknown as ChiefState;
    expect(covered.coverage[0]!.route).toBe("chief");

    const scheduled = parseToolResult(
      await app.tool("bot_mode_manage_chief_of_staff", { action: "set_schedule", intervalHours: 2 }, ctx),
    ) as unknown as ChiefState;
    expect(scheduled.intervalHours).toBe(2);

    const instructed = parseToolResult(
      await app.tool(
        "bot_mode_manage_chief_of_staff",
        { action: "set_instructions", instructions: "Only the numbers." },
        ctx,
      ),
    ) as unknown as ChiefState;
    expect(instructed.instructions).toBe("Only the numbers.");
    expect(instructed.instructionVersions).toHaveLength(2);

    const reset = parseToolResult(
      await app.tool("bot_mode_manage_chief_of_staff", { action: "reset_instructions" }, ctx),
    ) as unknown as ChiefState;
    expect(reset.instructions).not.toBe("Only the numbers.");

    await expect(
      app.tool("bot_mode_manage_chief_of_staff", { action: "set_schedule" }, ctx),
    ).rejects.toThrow("set_schedule needs paused or intervalHours");
    await expect(
      app.tool("bot_mode_manage_chief_of_staff", { action: "raise_held_back" }, ctx),
    ).rejects.toThrow("raise_held_back needs itemId");
  });

  it("merges approvals, reviews, messages, artifacts, routine runs and looks into one activity feed", async () => {
    const { app, worker } = await setup();
    await app.rpc("needsYou.add", {
      botId: worker.id,
      threadId: "thread-worker",
      kind: "approval",
      title: "Send the report",
      detail: "Email the client",
    });
    await app.tool(
      "bot_mode_artifact_create",
      { title: "Worker doc", kind: "document", content: { markdown: "# Doc" } },
      { threadId: "thread-worker" },
    );
    await app.rpc("reviews.record", {
      workerBotId: worker.id,
      threadId: "thread-worker",
      verdict: "Looks right",
      notes: "Checked the numbers",
    });
    const routine = (await app.rpc("routines.create", {
      botId: worker.id,
      name: "Daily report",
      instruction: "Write the report",
      cron: "0 9 * * *",
    })) as { id: string };
    await app.rpc("routines.run", { routineId: routine.id });
    await app.rpc("chief.lookNow", null);
    await app.tool(
      "bot_mode_message",
      { recipient: worker.name, message: "Please check the doc" },
      { threadId: "thread-chief" },
    );

    type Feed = { items: Array<{ id: string; kind: string; botId: string | null; title: string; at: number }> };
    const all = (await app.rpc("activity.list", {})) as Feed;
    const kinds = new Set(all.items.map((item) => item.kind));
    expect(kinds.has("approval")).toBe(true);
    expect(kinds.has("review")).toBe(true);
    expect(kinds.has("message")).toBe(true);
    expect(kinds.has("artifact")).toBe(true);
    expect(kinds.has("routine")).toBe(true);
    expect(kinds.has("look")).toBe(true);
    const timestamps = all.items.map((item) => item.at);
    expect([...timestamps].sort((a, b) => b - a)).toEqual(timestamps);
    expect(new Set(all.items.map((item) => item.id)).size).toBe(all.items.length);

    const workerFeed = (await app.rpc("activity.list", { botId: worker.id, limit: 50 })) as Feed;
    expect(workerFeed.items.every((item) => item.botId === worker.id || item.kind === "review" || item.kind === "message")).toBe(true);
    expect(workerFeed.items.some((item) => item.kind === "review")).toBe(true);
    expect(workerFeed.items.some((item) => item.kind === "look")).toBe(false);
    expect(workerFeed.items.some((item) => item.kind === "approval")).toBe(true);

    const limited = (await app.rpc("activity.list", { limit: 2 })) as Feed;
    expect(limited.items).toHaveLength(2);
  });
});
