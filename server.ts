import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { rpcContract } from "./contract";
import { registerBotModeCli } from "./lib/bots-cli";
import { START_MARKER, createBotModeService } from "./lib/service";
import { applySidebarMode } from "./lib/sidebar-prefs";
import { createBotStore } from "./lib/store";
import { registerBotModeTools } from "./lib/tools";

function createSerial() {
  const queues = new Map<string, Promise<void>>();
  return function serial<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const previous = queues.get(key) ?? Promise.resolve();
    const tail = previous.catch(() => undefined).then(fn);
    const parked = tail.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, parked);
    void parked.then(() => {
      if (queues.get(key) === parked) queues.delete(key);
    });
    return tail;
  };
}

export default async function plugin(bb: BbPluginApi) {
  const store = createBotStore(bb);
  store.ensureChief();
  const service = createBotModeService(bb, store);
  const serial = createSerial();

  try {
    const memories = await service.refreshMemory();
    if (memories.length > 0) bb.log.info(`loaded ${memories.length} memory record(s) from Basic Memory`);
  } catch (error) {
    bb.log.warn(`Basic Memory is not ready; memory tools will report the error: ${String(error)}`);
  }

  try {
    const skills = await service.refreshSkills();
    if (skills.length > 0) bb.log.info(`loaded ${skills.length} skill(s) from Basic Memory`);
  } catch (error) {
    bb.log.warn(`Basic Memory skills are not ready; skill tools will report the error: ${String(error)}`);
  }

  try {
    const hidden = await service.hideVisibleThreads();
    if (hidden > 0) bb.log.info(`hid ${hidden} bot conversation(s) from bb's thread list`);
  } catch (error) {
    bb.log.warn(`could not hide bot conversations from bb's thread list: ${String(error)}`);
  }

  bb.agents.configure((context) => {
    const thread = context.thread;
    const botId = store.cachedOwner(thread.id, {
      parentThreadId: thread.parentThreadId ?? null,
      sourceThreadId: thread.sourceThreadId ?? null,
    });
    if (!botId) return { tools: [], skills: [] };
    const bot = store.getBot(botId);
    if (!bot) return { tools: [], skills: [] };
    return service.agentConfigurationForBot(bot);
  });

  bb.agents.experimental_contributeMcpServers((context) => {
    const thread = context.thread;
    const botId = store.cachedOwner(thread.id, {
      parentThreadId: thread.parentThreadId ?? null,
      sourceThreadId: thread.sourceThreadId ?? null,
    });
    if (!botId || !store.getBot(botId)) return [];
    return service.apps.contributableServers(botId);
  });

  registerBotModeTools(bb, service);
  registerBotModeCli(bb, service);

  bb.http.route("GET", "/artifacts/view", (context) => {
    const artifactId = context.req.query("id") ?? "";
    const versionRaw = context.req.query("version");
    const version = versionRaw ? Number(versionRaw) : undefined;
    try {
      const html = service.artifacts.previewHtml(
        artifactId,
        version !== undefined && Number.isInteger(version) && version > 0 ? version : undefined,
      );
      return context.html(html);
    } catch (error) {
      return context.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 404);
    }
  });

  bb.http.route("GET", "/artifacts/public", (context) => {
    const artifactId = context.req.query("id") ?? "";
    const view = service.artifacts.publicViewHtml(artifactId);
    if (!view) return context.json({ ok: false, error: "Artifact not found." }, 404);
    return context.html(view.html);
  }, { auth: "none" });

  bb.http.route("GET", "/artifacts/export", (context) => {
    const artifactId = context.req.query("id") ?? "";
    const format = context.req.query("format") ?? "";
    const versionRaw = context.req.query("version");
    const version = versionRaw ? Number(versionRaw) : undefined;
    try {
      const file = service.artifacts.exportFile({
        artifactId,
        format,
        version: version !== undefined && Number.isInteger(version) && version > 0 ? version : undefined,
      });
      return new Response(file.body, {
        status: 200,
        headers: {
          "content-type": file.mimeType,
          "content-disposition": `attachment; filename="${file.name.replaceAll('"', "")}"`,
          "cache-control": "private, no-store",
        },
      });
    } catch (error) {
      return context.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 404);
    }
  });

  const schedulerTimer = setInterval(() => {
    void service
      .tickSchedules()
      .then((result) => {
        if (result.routines > 0 || result.looks > 0 || result.brief) {
          bb.log.info(
            `scheduler: ${result.routines} routine run(s), ${result.looks} proactive look(s)${result.brief ? ", morning brief sent" : ""}`,
          );
        }
      })
      .catch((error) => bb.log.warn(`scheduler tick failed: ${String(error)}`));
  }, 30_000);
  schedulerTimer.unref?.();
  bb.onDispose(() => clearInterval(schedulerTimer));

  bb.onInstall(async () => {
    await applySidebarMode(bb.sdk.system.uiPreferences, "openbot");
  });

  bb.experimental_hooks.on("message.dispatch", async (ctx) => {
    service.rememberLink(ctx.thread);
    for (const block of ctx.input.blocks) {
      if (block.type !== "text" || block.visibility !== "agent-only") continue;
      const token = block.text.match(START_MARKER)?.[1];
      if (!token || ctx.thread.originPluginId !== bb.pluginId) continue;
      const pending = store.pendingStart(token);
      if (!pending) continue;
      store.finishStart(token, ctx.thread.id);
      service.publish();
      return { action: "proceed" };
    }
    return { action: "proceed" };
  });

  bb.events.on("thread.created", ({ thread }) => {
    service.rememberLink(thread);
  });

  bb.events.on("experimental_thread.parentChanged", ({ thread }) => {
    service.rememberLink(thread);
  });

  bb.events.on("thread.deleted", ({ thread }) => {
    service.forgetThread(thread.id);
  });

  const mutateArtifacts = <T>(fn: () => Promise<T> | T): Promise<T> =>
    serial("artifacts", async () => {
      const result = await fn();
      service.publish();
      return result;
    });

  const mutateApps = <T>(fn: () => Promise<T> | T): Promise<T> =>
    serial("apps", async () => {
      const result = await fn();
      service.publish();
      return result;
    });

  bb.rpc.register(rpcContract, {
    snapshot: () => service.getSnapshot(),
    "bots.create": (input) => serial("registry", () => service.createBot(input)),
    "bots.update": (input) => serial("registry", () => service.updateBot(input)),
    "bots.remove": (input) => serial("registry", () => service.removeBot(input.botId)),
    "bots.get": (input) => service.getBot(input.botId),
    "bots.list": () => service.listBots(),
    "bots.templates": () => service.listBotTemplates(),
    "bots.duplicate": (input) =>
      serial("registry", () => service.duplicateBot(input.botId, input.name)),
    "bots.conversations": (input) => service.getBotConversations(input.botId),
    "agents.list": () => service.listAcpAgents(),
    "agents.setEnabled": (input) => serial("agents", () => service.setAcpAgentEnabled(input)),
    "threads.bind": (input) => serial(`thread:${input.threadId}`, () => service.bindThread(input)),
    "threads.unbind": (input) => serial(`thread:${input.threadId}`, () => service.unbindThread(input.threadId)),
    "threads.move": (input) => serial(`thread:${input.threadId}`, () => service.moveConversation(input)),
    "threads.start": (input) => serial("registry", () => service.startThread(input)),
    "threads.search": (input) => service.searchConversations(input),
    "threads.promptPreview": (input) => service.promptPreview(input.threadId),
    "needsYou.list": (input) => service.listNeeds(input.status),
    "needsYou.add": (input) => serial("needs-you", () => service.addNeed(input)),
    "needsYou.resolve": (input) => serial("needs-you", () => service.resolveNeed(input.id, input.status)),
    "proactivity.get": (input) => service.getProactivity(input.botId),
    "proactivity.set": (input) =>
      serial(`proactivity:${input.botId}`, () =>
        service.setProactivity(input.botId, { enabled: input.enabled, focuses: input.focuses }),
      ),
    "chief.state": () => service.getChiefState(),
    "chief.schedule.set": (input) => serial("chief", () => service.updateChiefSchedule(input)),
    "chief.coverage.set": (input) => serial("chief", () => service.updateChiefCoverage(input)),
    "chief.apps.set": (input) => serial("chief", () => service.updateChiefApps(input)),
    "chief.instructions.save": (input) => serial("chief", () => service.saveChiefInstructions(input)),
    "chief.instructions.restore": (input) =>
      serial("chief", () => service.restoreChiefInstructions(input.version)),
    "chief.instructions.reset": () => serial("chief", () => service.resetChiefInstructions()),
    "chief.lookNow": () => serial("chief", () => service.runChiefLook("look-now")),
    "chief.looks.list": () => service.listChiefLooks(),
    "chief.heldBack.list": () => service.listChiefHeldBack(),
    "chief.heldBack.raise": (input) => serial("needs-you", () => service.raiseHeldBack(input.itemId)),
    "chief.tasks.list": () => service.listChiefTasks(),
    "chief.made.list": () => service.listChiefMade(),
    "activity.list": (input) => service.listActivity(input),
    "settings.get": () => service.getSettings(),
    "settings.update": (input) => serial("settings", () => service.updateSettings(input)),
    "routines.list": () => service.listRoutines(),
    "routines.create": (input) => serial("routines", () => service.createRoutine(input)),
    "routines.update": (input) => serial("routines", () => service.updateRoutine(input)),
    "routines.delete": (input) => serial("routines", () => service.deleteRoutine(input.routineId)),
    "routines.pause": (input) => serial("routines", () => service.setRoutineEnabled(input.routineId, false)),
    "routines.resume": (input) => serial("routines", () => service.setRoutineEnabled(input.routineId, true)),
    "routines.run": (input) => serial("routines", () => service.runRoutine(input.routineId)),
    "routines.runs": (input) => service.listRoutineRuns(input.routineId, input.limit),
    "reviews.record": (input) =>
      serial(`review:${input.threadId}`, () =>
        service.recordReview({
          reviewerBotId: service.ensureChief().id,
          workerBotId: input.workerBotId,
          threadId: input.threadId,
          verdict: input.verdict,
          notes: input.notes ?? "",
          notifyWorker: input.notifyWorker ?? false,
        }),
      ),
    "reviews.list": (input) => service.listReviews(input),
    "messages.list": (input) => service.listMessages(input.limit),
    "memory.status": () => service.memoryStatus(),
    "memory.list": (input) => service.listMemories(input),
    "memory.create": (input) => serial("memory", () => service.createMemory(input)),
    "memory.update": (input) => serial("memory", () => service.updateMemory(input)),
    "memory.delete": (input) => serial("memory", () => service.deleteMemory(input.id)),
    "memory.import": (input) => serial("memory", () => service.importMemories(input)),
    "memory.projects": () => service.listMemoryProjects(),
    "memory.sources.list": (input) => service.listMemorySources(input),
    "memory.sources.add": (input) => serial("memory", () => service.addMemorySource(input)),
    "memory.sources.sync": (input) => serial("memory", () => service.syncMemorySource(input.id)),
    "memory.sources.setEnabled": (input) =>
      serial("memory", () => service.setMemorySourceEnabled(input.id, input.enabled)),
    "memory.sources.remove": (input) => serial("memory", () => service.removeMemorySource(input.id)),
    "skills.status": () => service.skillStatus(),
    "skills.list": (input) => service.listSkills(input),
    "skills.get": (input) => service.getSkill(input.slug),
    "skills.create": (input) => serial("skills", () => service.createSkill(input)),
    "skills.update": (input) => serial("skills", () => service.updateSkill(input)),
    "skills.delete": (input) => serial("skills", () => service.deleteSkill(input.slug)),
    "artifacts.list": (input) => service.artifacts.list(input),
    "artifacts.get": (input) => service.artifacts.get(input),
    "artifacts.create": (input) => mutateArtifacts(() => service.artifacts.create(input)),
    "artifacts.rewrite": (input) => mutateArtifacts(() => service.artifacts.rewrite(input)),
    "artifacts.edit": (input) => mutateArtifacts(() => service.artifacts.edit(input)),
    "artifacts.patch": (input) => mutateArtifacts(() => service.artifacts.patch(input)),
    "artifacts.rename": (input) => mutateArtifacts(() => service.artifacts.rename(input)),
    "artifacts.restore": (input) => mutateArtifacts(() => service.artifacts.restore(input)),
    "artifacts.pin": (input) => mutateArtifacts(() => service.artifacts.pin(input)),
    "artifacts.share": (input) => mutateArtifacts(() => service.artifacts.share(input)),
    "artifacts.delete": (input) => mutateArtifacts(() => service.artifacts.remove(input.artifactId)),
    "artifacts.duplicate": (input) => mutateArtifacts(() => service.artifacts.duplicate(input)),
    "artifacts.export": (input) => service.artifacts.exportInfo(input),
    "artifacts.comments.list": (input) => service.artifacts.comments.list(input.artifactId),
    "artifacts.comments.add": (input) => mutateArtifacts(() => service.artifacts.comments.add(input)),
    "artifacts.comments.resolve": (input) =>
      mutateArtifacts(() => service.artifacts.comments.resolve(input.commentId, input.resolved)),
    "artifacts.comments.delete": (input) => mutateArtifacts(() => service.artifacts.comments.remove(input.commentId)),
    "apps.list": (input) => service.apps.list(input),
    "apps.create": (input) => mutateApps(() => service.apps.create(input)),
    "apps.update": (input) => mutateApps(() => service.apps.update(input)),
    "apps.refresh": (input) => mutateApps(() => service.apps.refresh(input.appId)),
    "apps.delete": (input) => mutateApps(() => service.apps.remove(input.appId)),
  });
}
