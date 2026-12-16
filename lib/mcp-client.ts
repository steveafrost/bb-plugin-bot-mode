/**
 * Minimal Streamable HTTP MCP client used by the Apps page to check a server
 * and list the tools it offers. It talks JSON-RPC 2.0 over POST, accepting
 * either a plain JSON response or an SSE stream, and only reads `initialize`
 * and `tools/list`; no tool is ever called here.
 */

export interface ProbedMcpTool {
  name: string;
  description: string;
  effect: "read" | "write";
  destructive: boolean;
}

export interface ProbedMcpServer {
  tools: ProbedMcpTool[];
  skippedTools: string[];
}

export interface ProbeMcpOptions {
  headers?: Readonly<Record<string, string>>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
interface JsonObject {
  [key: string]: JsonValue;
}

const CLIENT_PROTOCOL_VERSION = "2025-03-26";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_PAGES = 50;
const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

export class McpClientError extends Error {}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanHeaders(headers: Readonly<Record<string, string>> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [name, value] of Object.entries(headers)) out[name] = value;
  return out;
}

function rpcErrorText(error: JsonValue): string {
  if (!isObject(error)) return "MCP server returned an error.";
  const message = typeof error.message === "string" ? error.message : "MCP server returned an error.";
  const code = typeof error.code === "number" ? ` (code ${error.code})` : "";
  return `${message}${code}`;
}

function collectSseMessages(body: string): JsonObject[] {
  const messages: JsonObject[] = [];
  const events = body.split(/\r\n\r\n|\n\n/);
  for (const event of events) {
    const dataLines: string[] = [];
    for (const line of event.split(/\r\n|\n/)) {
      if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed: unknown = JSON.parse(payload);
      if (Array.isArray(parsed)) {
        for (const item of parsed) if (isObject(item)) messages.push(item);
      } else if (isObject(parsed)) {
        messages.push(parsed);
      }
    } catch {
      // Ignore non-JSON SSE events (comments, keepalives).
    }
  }
  return messages;
}

async function readRpcMessage(response: Response, expectedId: number, url: string): Promise<JsonObject | null> {
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 300);
    throw new McpClientError(
      `MCP server at ${url} answered HTTP ${response.status}${detail ? `: ${detail}` : "."}`,
    );
  }
  if (response.status === 202 || response.status === 204) return null;
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const body = await response.text();
  if (!body.trim()) return null;
  let candidates: JsonObject[] = [];
  if (contentType.includes("text/event-stream") || body.trimStart().startsWith("event:") || body.trimStart().startsWith("data:")) {
    candidates = collectSseMessages(body);
  } else {
    try {
      const parsed: unknown = JSON.parse(body);
      if (Array.isArray(parsed)) {
        for (const item of parsed) if (isObject(item)) candidates.push(item);
      } else if (isObject(parsed)) {
        candidates.push(parsed);
      }
    } catch {
      throw new McpClientError(`MCP server at ${url} returned invalid JSON.`);
    }
  }
  const match = candidates.find((message) => message.id === expectedId) ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!match) throw new McpClientError(`MCP server at ${url} did not return a response to request ${expectedId}.`);
  if (match.error !== undefined && match.error !== null) throw new McpClientError(rpcErrorText(match.error));
  return match;
}

function parseToolsPage(result: JsonObject | null): { tools: ProbedMcpTool[]; skipped: string[]; nextCursor: string | null } {
  if (!result) return { tools: [], skipped: [], nextCursor: null };
  const rawTools = result.tools;
  if (!Array.isArray(rawTools)) return { tools: [], skipped: [], nextCursor: null };
  const tools: ProbedMcpTool[] = [];
  const skipped: string[] = [];
  for (const raw of rawTools) {
    if (!isObject(raw) || typeof raw.name !== "string") continue;
    const name = raw.name;
    if (!TOOL_NAME_PATTERN.test(name)) {
      skipped.push(name);
      continue;
    }
    const description = typeof raw.description === "string" ? raw.description : "";
    const annotations = isObject(raw.annotations) ? raw.annotations : {};
    const readOnly = annotations.readOnlyHint === true;
    const destructive = annotations.destructiveHint === true;
    tools.push({ name, description, effect: readOnly ? "read" : "write", destructive });
  }
  const nextCursor = typeof result.nextCursor === "string" && result.nextCursor ? result.nextCursor : null;
  return { tools, skipped, nextCursor };
}

export async function probeMcpServer(url: string, options: ProbeMcpOptions = {}): Promise<ProbedMcpServer> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const customHeaders = cleanHeaders(options.headers);
  const baseHeaders: Record<string, string> = {
    ...customHeaders,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };

  const send = async (payload: JsonObject, extraHeaders: Record<string, string> = {}): Promise<Response> => {
    try {
      return await fetchImpl(url, {
        method: "POST",
        headers: { ...baseHeaders, ...extraHeaders },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new McpClientError(`Could not reach MCP server at ${url}: ${reason}`);
    }
  };

  const initResponse = await send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: CLIENT_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "bb-bot-mode", version: "0.1.0" },
    },
  });
  const sessionId = initResponse.headers.get("mcp-session-id");
  const sessionHeaders: Record<string, string> = sessionId ? { "mcp-session-id": sessionId } : {};
  const initMessage = await readRpcMessage(initResponse, 1, url);
  const negotiatedVersion =
    initMessage && isObject(initMessage.result) && typeof initMessage.result.protocolVersion === "string"
      ? initMessage.result.protocolVersion
      : CLIENT_PROTOCOL_VERSION;
  const protocolHeaders = { ...sessionHeaders, "mcp-protocol-version": negotiatedVersion };

  // The initialized notification has no id and no response body; a server that
  // rejects it is already broken for tool calls, so surface that HTTP failure.
  const initialized = await send({ jsonrpc: "2.0", method: "notifications/initialized" }, protocolHeaders);
  if (!initialized.ok && initialized.status !== 202 && initialized.status !== 204) {
    const detail = (await initialized.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 300);
    throw new McpClientError(
      `MCP server at ${url} refused the initialized notification (HTTP ${initialized.status})${detail ? `: ${detail}` : "."}`,
    );
  }

  const tools: ProbedMcpTool[] = [];
  const skipped: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const requestId = page + 2;
    const params: JsonObject = cursor ? { cursor } : {};
    const response = await send({ jsonrpc: "2.0", id: requestId, method: "tools/list", params }, protocolHeaders);
    const message = await readRpcMessage(response, requestId, url);
    const result = message && isObject(message.result) ? message.result : null;
    const parsed = parseToolsPage(result);
    tools.push(...parsed.tools);
    skipped.push(...parsed.skipped);
    cursor = parsed.nextCursor;
    if (!cursor) break;
  }
  return { tools, skippedTools: skipped };
}
