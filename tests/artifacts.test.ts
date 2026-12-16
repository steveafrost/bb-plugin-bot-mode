import { afterEach, describe, expect, it } from "vitest";
import type {
  ArtifactComment,
  ArtifactDetail,
  ArtifactSummary,
  ArtifactWriteOutput,
} from "../contract";
import { applyJsonPatch, validateArtifactContent } from "../lib/artifacts";
import { exportArtifactFile, markdownToHtml, renderArtifactHtml } from "../lib/artifact-render";
import { backend, disposeBackends, newThreadRequest } from "./fixture";

afterEach(disposeBackends);

const doc = (markdown: string) => ({ markdown });

function parseToolResult(result: unknown): unknown {
  if (typeof result !== "string") throw new Error(`Expected a string tool result, got ${JSON.stringify(result)}`);
  return JSON.parse(result);
}

describe("artifact content validation and patch helpers", () => {
  it("validates every artifact kind and rejects malformed content", () => {
    expect(validateArtifactContent("document", doc("# Hi"))).toEqual(doc("# Hi"));
    expect(
      validateArtifactContent("slides", {
        slides: [{ layout: "title", blocks: [{ type: "text", text: "Hello" }] }],
      }),
    ).toBeTruthy();
    expect(
      validateArtifactContent("dashboard", {
        datasets: { sales: { columns: ["month", "total"], rows: [["Jan", 3]] } },
        widgets: [{ id: "w1", type: "metric", value: 3 }],
      }),
    ).toBeTruthy();
    expect(
      validateArtifactContent("sheet", {
        sheets: [{ name: "Sheet 1", columns: ["a"], rows: [[1]] }],
      }),
    ).toBeTruthy();
    expect(validateArtifactContent("diagram", { format: "mermaid", source: "graph TD\n A --> B" })).toBeTruthy();
    expect(
      validateArtifactContent("page", { entry: "index.html", files: { "index.html": "<h1>Hi</h1>" } }),
    ).toBeTruthy();

    expect(() => validateArtifactContent("document", {})).toThrow('document content needs a string "markdown".');
    expect(() => validateArtifactContent("slides", { slides: [{ layout: "nope", blocks: [] }] })).toThrow(
      'Slide 1 has unknown layout "nope".',
    );
    expect(() => validateArtifactContent("dashboard", { datasets: {}, widgets: [{ id: "w1", type: "radar" }] })).toThrow(
      'Widget 1 has unknown type "radar".',
    );
    expect(() => validateArtifactContent("sheet", { sheets: [] })).toThrow("Sheet content needs at least one sheet.");
    expect(() => validateArtifactContent("diagram", { format: "dot", source: "" })).toThrow(
      'Diagram content format must be "mermaid" or "svg".',
    );
    expect(() => validateArtifactContent("page", { entry: "missing.html", files: {} })).toThrow(
      'Page entry "missing.html" is not one of its files.',
    );
  });

  it("applies JSON Patch operations atomically", () => {
    const content = { slides: [{ layout: "title", blocks: [{ type: "text", text: "A" }] }] };
    const patched = applyJsonPatch(content, [
      { op: "test", path: "/slides/0/layout", value: "title" },
      { op: "replace", path: "/slides/0/blocks/0/text", value: "B" },
      { op: "add", path: "/slides/-", value: { layout: "blank", blocks: [] } },
      { op: "copy", from: "/slides/0/layout", path: "/copied" },
      { op: "move", from: "/copied", path: "/moved" },
    ]);
    expect(patched).toEqual({
      slides: [
        { layout: "title", blocks: [{ type: "text", text: "B" }] },
        { layout: "blank", blocks: [] },
      ],
      moved: "title",
    });
    // Original object stays untouched.
    expect(content.slides[0]!.blocks[0]!.text).toBe("A");

    expect(() =>
      applyJsonPatch(content, [
        { op: "replace", path: "/slides/0/layout", value: "blank" },
        { op: "test", path: "/slides/0/layout", value: "title" },
      ]),
    ).toThrow('Patch operation 2 (test) failed: the value at /slides/0/layout is not equal to the test value.');
    expect(() => applyJsonPatch(content, [{ op: "remove", path: "/missing" }])).toThrow(
      'Patch operation 1 (remove): path token "missing" was not found.',
    );
  });

  it("renders artifacts and exports only supported formats", () => {
    expect(markdownToHtml("# Title\n\nHello **world**")).toContain("<h1>Title</h1>");
    expect(renderArtifactHtml("document", "Doc", doc("# Hi"))).toContain("<!doctype html>");
    expect(() => exportArtifactFile("document", "Doc", doc("# Hi"), "pdf")).toThrow(
      'Export format "pdf" is not available for document artifacts here. Supported formats: markdown, html.',
    );
    expect(exportArtifactFile("document", "Doc", doc("# Hi"), "markdown")).toMatchObject({
      name: "Doc.md",
      mimeType: "text/markdown; charset=utf-8",
    });
    const sheet = exportArtifactFile(
      "sheet",
      "Budget",
      { sheets: [{ name: "Main", columns: ["item", "cost"], rows: [["Books", 12], ["Lunch, extra", 8]] }] },
      "csv",
    );
    expect(sheet.body).toBe("item,cost\r\nBooks,12\r\n\"Lunch, extra\",8\r\n");
    const svg = exportArtifactFile("diagram", "Flow", { format: "svg", source: "<svg></svg>" }, "svg");
    expect(svg.mimeType).toBe("image/svg+xml; charset=utf-8");
    expect(() => exportArtifactFile("diagram", "Flow", { format: "mermaid", source: "graph TD" }, "svg")).toThrow(
      "This diagram is Mermaid source, not SVG. Export it as html instead.",
    );
    const page = exportArtifactFile(
      "page",
      "Landing",
      { entry: "index.html", files: { "index.html": '<link href="app.css" rel="stylesheet"><h1>Hi</h1>' , "app.css": "h1{color:red}" } },
      "html",
    );
    expect(page.body).toContain("<style>h1{color:red}</style>");
  });
});

describe("artifacts RPC", () => {
  it("creates, reads and lists artifacts with versions and authors", async () => {
    const app = await backend();
    const created = (await app.rpc("artifacts.create", {
      title: "Plan",
      kind: "document",
      content: doc("# Plan\n\nFirst line."),
      note: "Initial draft",
    })) as ArtifactWriteOutput;
    expect(created.artifact).toMatchObject({
      title: "Plan",
      kind: "document",
      visibility: "private",
      pinned: false,
      author: { kind: "person", id: null, name: "You" },
      source: { threadId: null, botId: null },
      currentVersion: 1,
      versionCount: 1,
    });
    expect(created.version).toMatchObject({ version: 1, current: true, note: "Initial draft" });
    expect(created.artifact.id).toMatch(/^art_/);

    const second = (await app.rpc("artifacts.create", {
      title: "Budget",
      kind: "sheet",
      content: { sheets: [{ name: "Main", columns: ["item", "cost"], rows: [["Books", 12]] }] },
    })) as ArtifactWriteOutput;
    expect(second.artifact.id).not.toBe(created.artifact.id);

    const listed = (await app.rpc("artifacts.list", { search: "pla", kind: "document" })) as {
      items: ArtifactSummary[];
      total: number;
    };
    expect(listed.total).toBe(1);
    expect(listed.items[0]!.id).toBe(created.artifact.id);

    const detail = (await app.rpc("artifacts.get", { artifactId: created.artifact.id })) as ArtifactDetail;
    expect(detail.artifact.currentVersion).toBe(1);
    expect(detail.version.content).toEqual(doc("# Plan\n\nFirst line."));
    expect(detail.versions).toHaveLength(1);
    expect(detail.comments).toEqual([]);
    expect(detail.grants).toEqual([]);
    await expect(app.rpc("artifacts.get", { artifactId: "art_missing" })).rejects.toThrow(
      "Artifact not found: art_missing",
    );
  });

  it("edits all-or-none with exact single matches and rejects stale versions", async () => {
    const app = await backend();
    const created = (await app.rpc("artifacts.create", {
      title: "Notes",
      kind: "document",
      content: doc("alpha beta alpha\nGamma"),
    })) as ArtifactWriteOutput;
    const id = created.artifact.id;

    await expect(
      app.rpc("artifacts.edit", {
        artifactId: id,
        ifVersion: 1,
        edits: [{ old: "alpha", new: "ALPHA" }],
      }),
    ).rejects.toThrow("Edit 1 matched 2 times in the document Markdown; it must match exactly once. Nothing was changed.");
    await expect(
      app.rpc("artifacts.edit", {
        artifactId: id,
        ifVersion: 1,
        edits: [{ old: "missing", new: "x" }],
      }),
    ).rejects.toThrow("Edit 1 matched nothing in the document Markdown. Nothing was changed.");
    // A later failure refuses the whole edit: the first replacement is not saved.
    await expect(
      app.rpc("artifacts.edit", {
        artifactId: id,
        ifVersion: 1,
        edits: [
          { old: "Gamma", new: "Delta" },
          { old: "nope", new: "x" },
        ],
      }),
    ).rejects.toThrow("Edit 2 matched nothing");
    const afterFailure = (await app.rpc("artifacts.get", { artifactId: id })) as ArtifactDetail;
    expect(afterFailure.artifact.currentVersion).toBe(1);
    expect(afterFailure.version.content).toEqual(doc("alpha beta alpha\nGamma"));

    const edited = (await app.rpc("artifacts.edit", {
      artifactId: id,
      ifVersion: 1,
      edits: [
        { old: "alpha beta alpha", new: "One line" },
        { old: "Gamma", new: "Two" },
      ],
      note: "Tidy up",
    })) as ArtifactWriteOutput;
    expect(edited.version.version).toBe(2);
    expect(edited.version.content).toEqual(doc("One line\nTwo"));
    expect(edited.artifact.currentVersion).toBe(2);

    await expect(
      app.rpc("artifacts.edit", {
        artifactId: id,
        ifVersion: 1,
        edits: [{ old: "line", new: "changed" }],
      }),
    ).rejects.toThrow("Artifact has moved on to version 2. Read it and try again.");
  });

  it("rewrites, patches, restores and duplicates versions", async () => {
    const app = await backend();
    const created = (await app.rpc("artifacts.create", {
      title: "Deck",
      kind: "slides",
      content: { slides: [{ layout: "title", blocks: [{ type: "text", text: "Intro" }] }] },
    })) as ArtifactWriteOutput;
    const id = created.artifact.id;

    const rewritten = (await app.rpc("artifacts.rewrite", {
      artifactId: id,
      ifVersion: 1,
      content: { slides: [{ layout: "section", blocks: [{ type: "text", text: "Agenda" }] }] },
      note: "New deck",
    })) as ArtifactWriteOutput;
    expect(rewritten.version.version).toBe(2);

    const patched = (await app.rpc("artifacts.patch", {
      artifactId: id,
      ifVersion: 2,
      operations: [{ op: "replace", path: "/slides/0/blocks/0/text", value: "Agenda v2" }],
    })) as ArtifactWriteOutput;
    expect(patched.version.version).toBe(3);
    expect((patched.version.content as { slides: Array<{ blocks: Array<{ text: string }> }> }).slides[0]!.blocks[0]!.text).toBe(
      "Agenda v2",
    );

    await expect(
      app.rpc("artifacts.patch", {
        artifactId: id,
        ifVersion: 3,
        operations: [{ op: "replace", path: "/slides/0/layout", value: "not-a-layout" }],
      }),
    ).rejects.toThrow('Slide 1 has unknown layout "not-a-layout".');
    const stillThree = (await app.rpc("artifacts.get", { artifactId: id })) as ArtifactDetail;
    expect(stillThree.artifact.currentVersion).toBe(3);

    const restored = (await app.rpc("artifacts.restore", {
      artifactId: id,
      version: 1,
      ifVersion: 3,
    })) as ArtifactWriteOutput;
    expect(restored.version.version).toBe(4);
    expect(restored.version.restoredFrom).toBe(1);
    expect(restored.version.note).toBe("Restored from version 1");
    expect(restored.version.content).toEqual(created.version.content);

    const detail = (await app.rpc("artifacts.get", { artifactId: id })) as ArtifactDetail;
    expect(detail.versions.map((entry) => entry.version)).toEqual([4, 3, 2, 1]);
    expect(detail.versions[0]!.current).toBe(true);
    expect(detail.versions.filter((entry) => entry.current)).toHaveLength(1);

    const copy = (await app.rpc("artifacts.duplicate", {
      artifactId: id,
      version: 2,
      title: "Deck copy",
    })) as ArtifactSummary;
    expect(copy.id).not.toBe(id);
    expect(copy.title).toBe("Deck copy");
    expect(copy.currentVersion).toBe(1);
    const copyDetail = (await app.rpc("artifacts.get", { artifactId: copy.id })) as ArtifactDetail;
    expect(copyDetail.version.content).toEqual(rewritten.version.content);
  });

  it("renames, pins, filters, shares and deletes with history", async () => {
    const app = await backend();
    const first = (await app.rpc("artifacts.create", {
      title: "First",
      kind: "document",
      content: doc("one"),
    })) as ArtifactWriteOutput;
    const second = (await app.rpc("artifacts.create", {
      title: "Second",
      kind: "document",
      content: doc("two"),
    })) as ArtifactWriteOutput;

    const renamed = (await app.rpc("artifacts.rename", { artifactId: first.artifact.id, title: "Renamed" })) as ArtifactSummary;
    expect(renamed.title).toBe("Renamed");
    expect(renamed.currentVersion).toBe(1);

    await app.rpc("artifacts.pin", { artifactId: first.artifact.id, pinned: true });
    const pinnedList = (await app.rpc("artifacts.list", { view: "pinned" })) as { items: ArtifactSummary[]; total: number };
    expect(pinnedList.total).toBe(1);
    expect(pinnedList.items[0]!.id).toBe(first.artifact.id);
    expect(pinnedList.items[0]!.pinned).toBe(true);
    const allList = (await app.rpc("artifacts.list", { limit: 1 })) as { items: ArtifactSummary[]; total: number };
    expect(allList.total).toBe(2);
    expect(allList.items).toHaveLength(1);

    const shared = (await app.rpc("artifacts.share", {
      artifactId: second.artifact.id,
      visibility: "public",
      add: [{ who: "sam@example.com", role: "viewer" }, { who: "Team", role: "editor" }],
    })) as { artifact: ArtifactSummary; grants: Array<{ who: string; role: string; kind: string }> };
    expect(shared.artifact.visibility).toBe("public");
    expect(shared.grants).toEqual([
      { who: "Team", role: "editor", kind: "member" },
      { who: "sam@example.com", role: "viewer", kind: "invited" },
    ]);
    const updated = (await app.rpc("artifacts.share", {
      artifactId: second.artifact.id,
      add: [{ who: "Team", role: "viewer" }],
      remove: ["sam@example.com"],
    })) as { grants: Array<{ who: string; role: string; kind: string }> };
    expect(updated.grants).toEqual([{ who: "Team", role: "viewer", kind: "member" }]);

    const exported = (await app.rpc("artifacts.export", {
      artifactId: first.artifact.id,
      format: "markdown",
    })) as { name: string; mimeType: string; sizeBytes: number; url: string; version: number };
    expect(exported).toMatchObject({ name: "Renamed.md", mimeType: "text/markdown; charset=utf-8", version: 1 });
    expect(exported.sizeBytes).toBeGreaterThan(0);
    expect(exported.url).toContain(`/artifacts/export?id=${first.artifact.id}&format=markdown&version=1`);
    await expect(app.rpc("artifacts.export", { artifactId: first.artifact.id, format: "pdf" })).rejects.toThrow(
      'Export format "pdf" is not available for document artifacts here. Supported formats: markdown, html.',
    );

    const removed = await app.rpc("artifacts.delete", { artifactId: first.artifact.id });
    expect(removed).toEqual({ ok: true, artifactId: first.artifact.id });
    await expect(app.rpc("artifacts.get", { artifactId: first.artifact.id })).rejects.toThrow("Artifact not found");
    await expect(app.rpc("artifacts.delete", { artifactId: first.artifact.id })).rejects.toThrow("Artifact not found");
  });

  it("adds, resolves and deletes comments on an artifact", async () => {
    const app = await backend();
    const created = (await app.rpc("artifacts.create", {
      title: "Reviewed",
      kind: "document",
      content: doc("Body"),
    })) as ArtifactWriteOutput;
    const id = created.artifact.id;

    const comment = (await app.rpc("artifacts.comments.add", {
      artifactId: id,
      body: "Please tighten this.",
      quote: "Body",
    })) as ArtifactComment;
    expect(comment).toMatchObject({
      artifactId: id,
      version: 1,
      parentId: null,
      body: "Please tighten this.",
      quote: "Body",
      resolvedAt: null,
      author: { kind: "person", id: null, name: "You" },
    });
    expect(comment.id).toMatch(/^cmt_/);

    const reply = (await app.rpc("artifacts.comments.add", {
      artifactId: id,
      body: "Done",
      parentId: comment.id,
    })) as ArtifactComment;
    expect(reply.parentId).toBe(comment.id);

    const resolved = (await app.rpc("artifacts.comments.resolve", {
      commentId: comment.id,
      resolved: true,
    })) as ArtifactComment;
    expect(resolved.resolvedAt).toBeTypeOf("number");

    const list = (await app.rpc("artifacts.comments.list", { artifactId: id })) as ArtifactComment[];
    expect(list).toHaveLength(2);

    const deleted = await app.rpc("artifacts.comments.delete", { commentId: comment.id });
    expect(deleted).toEqual({ ok: true, commentId: comment.id });
    const after = (await app.rpc("artifacts.comments.list", { artifactId: id })) as ArtifactComment[];
    expect(after).toEqual([]);
    await expect(app.rpc("artifacts.comments.resolve", { commentId: "cmt_missing", resolved: true })).rejects.toThrow(
      "Comment not found: cmt_missing",
    );
  });

  it("serves artifact previews, exports and public views over HTTP", async () => {
    const app = await backend();
    const created = (await app.rpc("artifacts.create", {
      title: "Team Notes",
      kind: "document",
      content: doc("# Team Notes\n\nBody text"),
    })) as ArtifactWriteOutput;
    const id = created.artifact.id;

    const view = await app.harness.fetchHttp("GET", `/artifacts/view?id=${id}`);
    expect(view.status).toBe(200);
    expect(view.headers.get("content-type")).toContain("text/html");
    expect(await view.text()).toContain("<h1>Team Notes</h1>");

    const missing = await app.harness.fetchHttp("GET", "/artifacts/view?id=art_missing");
    expect(missing.status).toBe(404);

    const exported = await app.harness.fetchHttp("GET", `/artifacts/export?id=${id}&format=markdown`);
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toContain("text/markdown");
    expect(exported.headers.get("content-disposition")).toBe('attachment; filename="Team-Notes.md"');
    expect(await exported.text()).toContain("# Team Notes");

    const privatePublic = await app.harness.fetchHttp("GET", `/artifacts/public?id=${id}`);
    expect(privatePublic.status).toBe(404);

    await app.rpc("artifacts.share", { artifactId: id, visibility: "public" });
    const publicView = await app.harness.fetchHttp("GET", `/artifacts/public?id=${id}`);
    expect(publicView.status).toBe(200);
    expect(await publicView.text()).toContain("<h1>Team Notes</h1>");
  });

  it("lets a bound bot create and edit artifacts with its own authorship and source", async () => {
    const app = await backend();
    const bot = ((await app.rpc("snapshot", null)) as { bots: Array<{ id: string }> }).bots[0]!;
    app.addThread("bot-thread");
    await app.rpc("threads.bind", { threadId: "bot-thread", botId: bot.id });
    void newThreadRequest;

    const created = await app.tool(
      "bot_mode_artifact_create",
      { kind: "document", title: "Bot doc", content: doc("Hello") },
      { threadId: "bot-thread" },
    );
    const createdJson = parseToolResult(created) as {
      ok: boolean;
      artifact: ArtifactSummary;
    };
    expect(createdJson.ok).toBe(true);
    expect(createdJson.artifact.author).toMatchObject({ kind: "bot", id: bot.id });
    expect(createdJson.artifact.source).toEqual({ threadId: "bot-thread", botId: bot.id });

    const read = await app.tool(
      "bot_mode_artifact_read",
      { id: createdJson.artifact.id },
      { threadId: "bot-thread" },
    );
    const readJson = parseToolResult(read) as ArtifactDetail;
    expect(readJson.version.content).toEqual(doc("Hello"));

    const edited = await app.tool(
      "bot_mode_artifact_edit",
      { id: createdJson.artifact.id, if_version: 1, edits: [{ old: "Hello", new: "Hello there" }] },
      { threadId: "bot-thread" },
    );
    const editedJson = parseToolResult(edited) as ArtifactWriteOutput & { ok: boolean };
    expect(editedJson.ok).toBe(true);
    expect(editedJson.version.version).toBe(2);

    const conflict = await app.tool(
      "bot_mode_artifact_edit",
      { id: createdJson.artifact.id, if_version: 1, edits: [{ old: "Hello", new: "Nope" }] },
      { threadId: "bot-thread" },
    );
    const conflictJson = parseToolResult(conflict) as { ok: boolean; conflict: boolean; currentVersion: number };
    expect(conflictJson).toMatchObject({ ok: false, conflict: true, currentVersion: 2 });

    const deleted = await app.tool(
      "bot_mode_artifact_manage",
      { action: "delete", id: createdJson.artifact.id },
      { threadId: "bot-thread" },
    );
    const deletedJson = parseToolResult(deleted);
    expect(deletedJson).toEqual({ ok: true, artifactId: createdJson.artifact.id });
  });
});
