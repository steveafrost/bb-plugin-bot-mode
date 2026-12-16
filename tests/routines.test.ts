import { afterEach, describe, expect, it } from "vitest";
import type { Bot, Routine, RoutineRun } from "../contract";
import { briefDayMatches, nextCronRun, parseCron, zonedDateTimeParts } from "../lib/routines";
import { createBotModeService } from "../lib/service";
import { createBotStore } from "../lib/store";
import { backend, disposeBackends } from "./fixture";

afterEach(disposeBackends);

describe("cron helpers", () => {
  it("parses lists, ranges and steps and rejects malformed expressions", () => {
    const cron = parseCron("*/15 9-17 * * 1-5");
    expect([...cron.minutes].sort((a, b) => a - b)).toEqual([0, 15, 30, 45]);
    expect([...cron.hours].sort((a, b) => a - b)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(cron.dowRestricted).toBe(true);
    expect(() => parseCron("0 9 * *")).toThrow("five fields");
    expect(() => parseCron("99 9 * * *")).toThrow("out of range");
    expect(() => parseCron("0 9 * * nope")).toThrow("is invalid");
  });

  it("finds the next matching minute in the schedule timezone", () => {
    // 2026-12-16 is a Wednesday. 08:30 UTC is 09:30 in Europe/Berlin (UTC+1).
    const after = Date.parse("2026-12-16T08:30:00.000Z");
    const next = nextCronRun("0 10 * * 1-5", "Europe/Berlin", after);
    expect(new Date(next!).toISOString()).toBe("2026-12-16T09:00:00.000Z");
    const weekend = nextCronRun("0 10 * * 1-5", "UTC", Date.parse("2026-12-18T11:00:00.000Z"));
    expect(new Date(weekend!).toISOString()).toBe("2026-12-21T10:00:00.000Z");
    expect(() => nextCronRun("0 10 * * *", "Not/AZone", after)).toThrow("Unknown time zone");
  });

  it("matches morning brief days", () => {
    expect(briefDayMatches("weekdays", 3)).toBe(true);
    expect(briefDayMatches("weekdays", 6)).toBe(false);
    expect(briefDayMatches("mon,wed,fri", 5)).toBe(true);
    expect(briefDayMatches("sat-sun", 0)).toBe(true);
    expect(briefDayMatches("daily", 4)).toBe(true);
  });
});

describe("routines and scheduled checks", () => {
  it("creates, updates, pauses, resumes, runs and deletes routines", async () => {
    const app = await backend();
    const bot = await app.createBot({ name: "Reporter", role: "Writes reports" });
    app.addThread("thread-reporter");
    await app.bind("thread-reporter", bot.id, true);

    const created = (await app.rpc("routines.create", {
      botId: bot.id,
      name: "Morning numbers",
      instruction: "Send the morning numbers.",
      cron: "0  9 * * 1-5",
      timezone: "UTC",
    })) as Routine;
    expect(created.id).toMatch(/^rtn_/);
    expect(created.cron).toBe("0 9 * * 1-5");
    expect(created.enabled).toBe(true);
    expect(created.nextRunAt).toBeGreaterThan(Date.now());

    const updated = (await app.rpc("routines.update", {
      routineId: created.id,
      name: "Daily numbers",
      cron: "30 8 * * *",
    })) as Routine;
    expect(updated.name).toBe("Daily numbers");
    expect(updated.cron).toBe("30 8 * * *");

    const paused = (await app.rpc("routines.pause", { routineId: created.id })) as Routine;
    expect(paused.enabled).toBe(false);
    expect(paused.nextRunAt).toBeNull();
    await expect(app.rpc("routines.run", { routineId: created.id })).rejects.toThrow("Routine is paused");

    const resumed = (await app.rpc("routines.resume", { routineId: created.id })) as Routine;
    expect(resumed.enabled).toBe(true);
    expect(resumed.nextRunAt).toBeGreaterThan(Date.now());

    const run = (await app.rpc("routines.run", { routineId: created.id })) as RoutineRun;
    expect(run.status).toBe("succeeded");
    expect(run.threadId).toBe("thread-reporter");
    expect(app.sends).toHaveLength(1);
    expect(JSON.stringify(app.sends[0])).toContain("Send the morning numbers.");
    expect(JSON.stringify(app.sends[0])).toContain("[Scheduled routine: Daily numbers]");

    const runs = (await app.rpc("routines.runs", { routineId: created.id })) as RoutineRun[];
    expect(runs).toHaveLength(1);
    expect(runs[0]!.id).toBe(run.id);

    const listed = (await app.rpc("routines.list", null)) as Routine[];
    expect(listed.map((item) => item.id)).toEqual([created.id]);
    const snapshot = (await app.rpc("snapshot", null)) as { routines: Routine[] };
    expect(snapshot.routines).toHaveLength(1);

    await expect(app.rpc("routines.delete", { routineId: created.id })).resolves.toEqual({ ok: true, routineId: created.id });
    expect(await app.rpc("routines.list", null)).toEqual([]);
    await expect(app.rpc("routines.delete", { routineId: created.id })).rejects.toThrow("Routine not found");
  });

  it("rejects invalid cron, timezone and unbound conversations", async () => {
    const app = await backend();
    const bot = await app.createBot({ name: "Unbound" });
    await expect(
      app.rpc("routines.create", { botId: bot.id, name: "Bad", instruction: "x", cron: "0 9 * *", timezone: "UTC" }),
    ).rejects.toThrow("five fields");
    await expect(
      app.rpc("routines.create", { botId: bot.id, name: "Bad", instruction: "x", cron: "0 9 * * *", timezone: "Mars/Olympus" }),
    ).rejects.toThrow("Unknown time zone");

    const routine = (await app.rpc("routines.create", {
      botId: bot.id,
      name: "No place",
      instruction: "Do the thing.",
      cron: "0 9 * * *",
      timezone: "UTC",
    })) as Routine;
    const run = (await app.rpc("routines.run", { routineId: routine.id })) as RoutineRun;
    expect(run.status).toBe("failed");
    expect(run.error).toContain("no bound conversation");
  });

  it("executes due routines on a tick and schedules the next run", async () => {
    const app = await backend();
    const bot = await app.createBot({ name: "Tick" });
    app.addThread("thread-tick");
    await app.bind("thread-tick", bot.id, true);
    const routine = (await app.rpc("routines.create", {
      botId: bot.id,
      name: "Minute task",
      instruction: "Tick now.",
      cron: "* * * * *",
      timezone: "UTC",
    })) as Routine;
    const service = createBotModeService(app.bb, createBotStore(app.bb));
    const dueAt = routine.nextRunAt!;
    const result = await service.tickSchedules(dueAt);
    expect(result.routines).toBe(1);
    expect(app.sends).toHaveLength(1);
    expect(JSON.stringify(app.sends[0])).toContain("Tick now.");
    const runs = (await app.rpc("routines.runs", { routineId: routine.id })) as RoutineRun[];
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("succeeded");
    const after = (await app.rpc("routines.list", null)) as Routine[];
    expect(after[0]!.lastStatus).toBe("succeeded");
    expect(after[0]!.nextRunAt!).toBeGreaterThan(dueAt);
    // A second tick at the same instant does not run it again.
    expect((await service.tickSchedules(dueAt)).routines).toBe(0);
  });

  it("runs proactive check-ins on the interval only after the baseline tick", async () => {
    const app = await backend();
    const bot = await app.createBot({ name: "Watcher", role: "Watches inbox" });
    app.addThread("thread-watcher");
    await app.bind("thread-watcher", bot.id, true);
    await app.rpc("proactivity.set", {
      botId: bot.id,
      enabled: true,
      focuses: [{ watch: "Inbox", lookFor: "Anything from the client" }],
    });
    await app.rpc("settings.update", { checkinIntervalHours: 4, chiefBriefEnabled: false });
    const service = createBotModeService(app.bb, createBotStore(app.bb));
    const t0 = Date.parse("2026-12-16T10:00:00.000Z");
    expect((await service.tickSchedules(t0)).looks).toBe(0);
    expect(app.sends).toHaveLength(0);
    expect((await service.tickSchedules(t0 + 3 * 3_600_000)).looks).toBe(0);
    expect((await service.tickSchedules(t0 + 4 * 3_600_000 + 1000)).looks).toBe(1);
    expect(app.sends).toHaveLength(1);
    expect(JSON.stringify(app.sends[0])).toContain("[Proactive check for Watcher]");
    expect(JSON.stringify(app.sends[0])).toContain("Anything from the client");
  });

  it("sends one morning brief per day within the configured hour", async () => {
    const app = await backend();
    const snapshot = (await app.rpc("snapshot", null)) as { chiefId: string };
    app.addThread("thread-chief");
    await app.bind("thread-chief", snapshot.chiefId, true);
    await app.needsYou({ botId: snapshot.chiefId, title: "Approve the invoice" });
    const t0 = Date.parse("2026-12-16T15:20:00.000Z");
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const hour = zonedDateTimeParts(t0, zone).hour;
    await app.rpc("settings.update", {
      briefHour: hour,
      briefDays: "daily",
      proactivityEnabled: true,
      chiefBriefEnabled: true,
    });
    const service = createBotModeService(app.bb, createBotStore(app.bb));
    const first = await service.tickSchedules(t0);
    expect(first.brief).toBe(true);
    expect(app.sends).toHaveLength(1);
    expect(JSON.stringify(app.sends[0])).toContain("[Scheduled morning brief");
    expect(JSON.stringify(app.sends[0])).toContain("Approve the invoice");
    const second = await service.tickSchedules(t0 + 60_000);
    expect(second.brief).toBe(false);
    expect(app.sends).toHaveLength(1);
  });

  it("skips proactive checks and briefs when proactivity is off", async () => {
    const app = await backend();
    const snapshot = (await app.rpc("snapshot", null)) as { chiefId: string };
    app.addThread("thread-chief");
    await app.bind("thread-chief", snapshot.chiefId, true);
    const t0 = Date.parse("2026-12-16T15:20:00.000Z");
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    await app.rpc("settings.update", { briefHour: zonedDateTimeParts(t0, zone).hour, briefDays: "daily", proactivityEnabled: false });
    const service = createBotModeService(app.bb, createBotStore(app.bb));
    const result = await service.tickSchedules(t0);
    expect(result.brief).toBe(false);
    expect(result.looks).toBe(0);
    expect(app.sends).toHaveLength(0);
  });
});
