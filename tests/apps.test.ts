import { afterEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import type { App } from "../contract";
import { probeMcpServer } from "../lib/mcp-client";
import { backend, disposeBackends } from "./fixture";

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  await disposeBackends();
});

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body?: Record<string, unknown>, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(body ? JSON.stringify(body) : "");
}

async function startMcpStub(): Promise<{ base: string; requireAuth: string | null }> {
  let requireAuth: string | null = "Bearer test-token";
  const server = createServer(async (request, response) => {
    try {
      const raw = await readBody(request);
      const message = JSON.parse(raw) as { id?: number; method?: string; params?: { cursor?: string } };
      if (requireAuth && request.headers.authorization !== requireAuth) {
        json(response, 401, { error: "unauthorized" });
        return;
      }
      if (message.method === "initialize") {
        json(
          response,
          200,
          {
            jsonrpc: "2.0",
            id: message.id,
            result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } },
          },
          { "mcp-session-id": "session-1" },
        );
        return;
      }
      if (message.method === "notifications/initialized") {
        response.writeHead(202);
        response.end();
        return;
      }
      if (message.method === "tools/list") {
        if (request.headers["mcp-session-id"] !== "session-1") {
          json(response, 400, { jsonrpc: "2.0", id: message.id, error: { code: -32600, message: "missing session" } });
          return;
        }
        const page = message.params?.cursor === "page-2"
          ? {
              tools: [
                { name: "search_docs", description: "Search the docs", annotations: { readOnlyHint: true } },
                { name: "has spaces", description: "Invalid name", annotations: {} },
              ],
            }
          : {
              tools: [{ name: "delete_item", description: "Delete an item", annotations: { destructiveHint: true } }],
              nextCursor: "page-2",
            };
        if (request.url?.startsWith("/sse")) {
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: page })}\n\n`);
          return;
        }
        json(response, 200, { jsonrpc: "2.0", id: message.id, result: page });
        return;
      }
      json(response, 404, { error: "unknown method" });
    } catch (error) {
      json(response, 500, { error: String(error) });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return {
    base: `http://127.0.0.1:${port}`,
    get requireAuth() {
      return requireAuth;
    },
    set requireAuth(value: string | null) {
      requireAuth = value;
    },
  } as { base: string; requireAuth: string | null };
}

describe("MCP app probing", () => {
  it("reads paginated tools, preserves annotations and skips invalid names", async () => {
    const stub = await startMcpStub();
    const probed = await probeMcpServer(`${stub.base}/mcp`, { headers: { Authorization: "Bearer test-token" } });
    expect(probed.tools).toEqual([
      { name: "delete_item", description: "Delete an item", effect: "write", destructive: true },
      { name: "search_docs", description: "Search the docs", effect: "read", destructive: false },
    ]);
    expect(probed.skippedTools).toEqual(["has spaces"]);

    const sse = await probeMcpServer(`${stub.base}/sse`, { headers: { Authorization: "Bearer test-token" } });
    expect(sse.tools.map((tool) => tool.name)).toEqual(["delete_item", "search_docs"]);
  });

  it("reports a missing credential without leaking the header value", async () => {
    const stub = await startMcpStub();
    await expect(probeMcpServer(`${stub.base}/mcp`, { headers: { Authorization: "Bearer wrong" } })).rejects.toThrow(
      "answered HTTP 401",
    );
    await expect(probeMcpServer(`${stub.base}/mcp`)).rejects.toThrow("answered HTTP 401");
    await expect(probeMcpServer("http://127.0.0.1:9/mcp")).rejects.toThrow("Could not reach");
  });
});

describe("apps RPC", () => {
  it("creates, lists, updates, refreshes and removes a custom MCP app", async () => {
    const stub = await startMcpStub();
    const app = await backend();

    const created = (await app.rpc("apps.create", {
      title: "Docs MCP",
      url: `${stub.base}/mcp`,
      headers: { Authorization: "Bearer test-token" },
      summary: "Internal docs",
    })) as App;
    expect(created).toMatchObject({
      title: "Docs MCP",
      vendor: "127.0.0.1",
      summary: "Internal docs",
      enabled: true,
      status: "connected",
      hasCredential: true,
      lastError: null,
      skippedTools: ["has spaces"],
    });
    expect(created.tools.map((tool) => tool.ref)).toEqual([
      `${created.id}/delete_item`,
      `${created.id}/search_docs`,
    ]);
    expect(JSON.stringify(created)).not.toContain("Bearer test-token");

    const listed = (await app.rpc("apps.list", { search: "docs" })) as App[];
    expect(listed.map((entry) => entry.id)).toEqual([created.id]);
    expect((await app.rpc("apps.list", { search: "nothing" })) as App[]).toEqual([]);

    const off = (await app.rpc("apps.update", { appId: created.id, enabled: false })) as App;
    expect(off).toMatchObject({ enabled: false, status: "not-connected" });
    const on = (await app.rpc("apps.update", { appId: created.id, enabled: true })) as App;
    expect(on.status).toBe("connected");

    stub.requireAuth = "Bearer rotated";
    const failed = (await app.rpc("apps.refresh", { appId: created.id })) as App;
    expect(failed.status).toBe("needs-attention");
    expect(failed.lastError).toContain("HTTP 401");
    expect(failed.tools).toHaveLength(2);

    stub.requireAuth = "Bearer test-token";
    const fixed = (await app.rpc("apps.refresh", { appId: created.id })) as App;
    expect(fixed).toMatchObject({ status: "connected", lastError: null });

    expect(await app.rpc("apps.delete", { appId: created.id })).toEqual({ ok: true, appId: created.id });
    expect((await app.rpc("apps.list", {})) as App[]).toEqual([]);
    await expect(app.rpc("apps.refresh", { appId: created.id })).rejects.toThrow("App not found");
  });

  it("marks an unreachable or unauthorised server as needing attention", async () => {
    const stub = await startMcpStub();
    const app = await backend();
    const unauthorised = (await app.rpc("apps.create", {
      title: "Needs key",
      url: `${stub.base}/mcp`,
    })) as App;
    expect(unauthorised).toMatchObject({ status: "needs-attention", enabled: true, hasCredential: false });
    expect(unauthorised.lastError).toContain("HTTP 401");

    const unreachable = (await app.rpc("apps.create", {
      title: "Gone",
      url: "http://127.0.0.1:9/mcp",
    })) as App;
    expect(unreachable.status).toBe("needs-attention");
    expect(unreachable.lastError).toContain("Could not reach MCP server");

    const recovered = (await app.rpc("apps.update", {
      appId: unauthorised.id,
      headers: { Authorization: "Bearer test-token" },
    })) as App;
    expect(recovered).toMatchObject({ status: "connected", hasCredential: true, lastError: null });
    expect(recovered.tools).toHaveLength(2);

    const cleared = (await app.rpc("apps.update", { appId: unauthorised.id, headers: null })) as App;
    expect(cleared).toMatchObject({ status: "needs-attention", hasCredential: false });
    expect(cleared.tools).toEqual([]);
  });

  it("contributes connected apps to bound bot sessions only", async () => {
    const stub = await startMcpStub();
    const app = await backend();
    const bot = await app.createBot({ name: "Researcher" });
    await app.bind("app-thread", bot.id);
    const created = (await app.rpc("apps.create", {
      title: "Docs MCP",
      url: `${stub.base}/mcp`,
      headers: { Authorization: "Bearer test-token" },
      botIds: [bot.id],
    })) as App;

    const provider = app.harness.registrations.experimental_mcpServersProvider;
    expect(provider).toBeTruthy();
    const boundContext = makePluginAgentConfigurationContext({ thread: { id: "app-thread" } });
    const unboundContext = makePluginAgentConfigurationContext({ thread: { id: "other-thread" } });
    expect(provider!(boundContext)).toEqual([
      {
        name: expect.stringMatching(/^app_/),
        url: `${stub.base}/mcp`,
        headers: { Authorization: "Bearer test-token" },
      },
    ]);
    expect(provider!(unboundContext)).toEqual([]);

    const config = await app.configure({ id: "app-thread" });
    expect(config.instructions).toContain("## Apps");
    expect(config.instructions).toContain("Docs MCP");

    await app.rpc("apps.update", { appId: created.id, enabled: false });
    expect(provider!(boundContext)).toEqual([]);
  });

  it("keeps app grants per Bot, with no grants meaning no Bot", async () => {
    const stub = await startMcpStub();
    const app = await backend();
    const allowed = await app.createBot({ name: "Allowed" });
    const blocked = await app.createBot({ name: "Blocked" });
    await app.bind("allowed-thread", allowed.id);
    await app.bind("blocked-thread", blocked.id);
    const created = (await app.rpc("apps.create", {
      title: "Docs MCP",
      url: `${stub.base}/mcp`,
      headers: { Authorization: "Bearer test-token" },
      botIds: [allowed.id],
    })) as App;
    expect(created.botIds).toEqual([allowed.id]);

    const provider = app.harness.registrations.experimental_mcpServersProvider!;
    const allowedContext = makePluginAgentConfigurationContext({ thread: { id: "allowed-thread" } });
    const blockedContext = makePluginAgentConfigurationContext({ thread: { id: "blocked-thread" } });
    expect(provider(allowedContext)).toHaveLength(1);
    expect(provider(blockedContext)).toEqual([]);
    expect((await app.configure({ id: "blocked-thread" })).instructions).not.toContain("Docs MCP");

    const closed = (await app.rpc("apps.update", { appId: created.id, botIds: [] })) as App;
    expect(closed.botIds).toEqual([]);
    expect(provider(allowedContext)).toEqual([]);
    const opened = (await app.rpc("apps.update", { appId: created.id, botIds: [allowed.id, blocked.id] })) as App;
    expect(opened.botIds).toEqual([allowed.id, blocked.id]);
    expect(provider(blockedContext)).toHaveLength(1);
  });
});
