/**
 * HTTP-based MCP transports: Streamable HTTP and Legacy SSE.
 */

import type { JsonRpcRequest, JsonRpcResponse, JsonRpcNotification } from "./types.js";
import { fetchPublicMcp } from "./public-http.js";

/** Default timeout for HTTP-based MCP requests (ms) */
export const MCP_HTTP_TIMEOUT_MS = 60_000;

/** Wrap fetch with an AbortController timeout */
export function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  return fetchPublicMcp(url, init, timeoutMs);
}

type McpFetch = typeof fetchWithTimeout;

/** Keep upstream bodies, request arguments and credentials out of logs and
 * error messages. Only retain a validated login link for OAuth recovery. */
async function httpFailure(response: Response, label: string): Promise<Error> {
  const error = new Error(`${label} request failed: ${response.status}`) as Error & {
    httpStatus?: number; loginUrl?: string;
  };
  error.httpStatus = response.status;
  if (response.status === 401 && response.body) {
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        length += item.value.byteLength;
        if (length > 4096) return error;
        chunks.push(item.value);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const link = body?.error?.data?.loginUrl ?? body?.data?.loginUrl;
      if (typeof link === "string" && link.length <= 2048) {
        const url = new URL(link);
        if (url.protocol === "https:" && !url.username && !url.password) error.loginUrl = url.toString();
      }
    } catch { /* An invalid error body has no usable login link. */ }
    finally { await reader.cancel().catch(() => {}); }
  } else {
    await response.body?.cancel().catch(() => {});
  }
  return error;
}

/** Abstract transport interface for MCP communication */
export interface McpTransport {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  sendRequest(request: JsonRpcRequest): Promise<JsonRpcResponse>;
  sendNotification(notification: JsonRpcNotification): Promise<void>;
  isConnected(): boolean;
}

/** Streamable HTTP transport — current MCP standard */
export class StreamableHttpTransport implements McpTransport {
  private connected = false;
  private sessionId: string | null = null;

  constructor(
    private serverUrl: string,
    private headers: Record<string, string> = {},
    private fetcher: McpFetch = fetchWithTimeout,
  ) {}

  async connect(): Promise<void> {
    // Mark as connected — the actual initialize handshake is done by McpClient.initialize()
    // which sends the initialize request via sendRequest() and extracts the session ID.
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.sessionId = null;
  }

  async sendRequest(request: JsonRpcRequest): Promise<JsonRpcResponse> {
    if (!this.connected) throw new Error("Transport not connected");

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
      ...this.headers,
    };
    if (this.sessionId) {
      headers["mcp-session-id"] = this.sessionId;
    }

    const reqBody = JSON.stringify(request);
    const startMs = Date.now();

    let response: Response;
    try {
      response = await this.fetcher(this.serverUrl, {
        method: "POST",
        headers,
        body: reqBody,
      }, MCP_HTTP_TIMEOUT_MS);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        const durationMs = Date.now() - startMs;
        console.error(`[MCP:HTTP] ── TIMEOUT (${durationMs}ms) ── request aborted after ${MCP_HTTP_TIMEOUT_MS}ms`);
        return { jsonrpc: "2.0", id: request.id, error: { code: -32000, message: `MCP request timed out after ${MCP_HTTP_TIMEOUT_MS / 1000}s` } };
      }
      throw err;
    }

    const durationMs = Date.now() - startMs;

    if (!response.ok) {
      throw await httpFailure(response, "MCP");
    }

    // Capture session ID from response header (set on first request, e.g. initialize)
    const respSessionId = response.headers.get("mcp-session-id");
    if (respSessionId) {
      this.sessionId = respSessionId;
    }

    const contentType = response.headers.get("content-type") ?? "";

    // Handle SSE response (streaming)
    if (contentType.includes("text/event-stream")) {
      console.log(`[MCP:HTTP] ── RESPONSE SSE (${durationMs}ms) ── streaming...`);
      return this.parseSSEResponse(response, request.id);
    }

    // Handle direct JSON response
    const jsonResp = (await response.json()) as JsonRpcResponse;
    return jsonResp;
  }

  async sendNotification(notification: JsonRpcNotification): Promise<void> {
    if (!this.connected) throw new Error("Transport not connected");

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...this.headers,
    };
    if (this.sessionId) {
      headers["mcp-session-id"] = this.sessionId;
    }

    await this.fetcher(this.serverUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(notification),
    }, MCP_HTTP_TIMEOUT_MS);
  }

  isConnected(): boolean {
    return this.connected;
  }

  private async parseSSEResponse(response: Response, requestId: number | string): Promise<JsonRpcResponse> {
    const text = await response.text();
    const lines = text.split("\n");

    for (const line of lines) {
      if (line.startsWith("data: ")) {
        const data = line.slice(6).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const parsed = JSON.parse(data) as JsonRpcResponse;
          if (parsed.id === requestId) return parsed;
        } catch {
          // Skip non-JSON lines
        }
      }
    }

    throw new Error("No matching response found in SSE stream");
  }
}

/** Legacy SSE transport for older MCP servers */
export class LegacySseTransport implements McpTransport {
  private connected = false;
  private messageEndpoint: string | null = null;

  constructor(
    private sseUrl: string,
    private headers: Record<string, string> = {},
    private fetcher: McpFetch = fetchWithTimeout,
  ) {}

  async connect(): Promise<void> {
    // For legacy SSE, we do a GET to the SSE endpoint to discover the message endpoint
    const response = await this.fetcher(this.sseUrl, {
      headers: { ...this.headers, Accept: "text/event-stream" },
    }, MCP_HTTP_TIMEOUT_MS);

    if (!response.ok) {
      throw new Error(`SSE endpoint returned ${response.status}`);
    }

    const lines = (await response.text()).split(/\r?\n/);
    let endpoint = this.sseUrl;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]!;
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (lines[index - 1]?.trim() === "event: endpoint") { endpoint = data; break; }
      if (data.startsWith("{")) {
        try {
          const value = JSON.parse(data) as { endpoint?: unknown };
          if (typeof value.endpoint === "string") { endpoint = value.endpoint; break; }
        } catch { /* Ignore unrelated SSE data. */ }
      }
    }
    const target = new URL(endpoint, this.sseUrl);
    if (target.origin !== new URL(this.sseUrl).origin || target.username || target.password) {
      throw new Error("MCP SSE message endpoint must have the same origin.");
    }
    this.messageEndpoint = target.toString();

    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.messageEndpoint = null;
  }

  async sendRequest(request: JsonRpcRequest): Promise<JsonRpcResponse> {
    if (!this.connected || !this.messageEndpoint) throw new Error("Transport not connected");

    const reqBody = JSON.stringify(request);
    const startMs = Date.now();

    let response: Response;
    try {
      response = await this.fetcher(this.messageEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...this.headers },
        body: reqBody,
      }, MCP_HTTP_TIMEOUT_MS);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        const durationMs = Date.now() - startMs;
        console.error(`[MCP:SSE] ── TIMEOUT (${durationMs}ms) ── request aborted after ${MCP_HTTP_TIMEOUT_MS}ms`);
        return { jsonrpc: "2.0", id: request.id, error: { code: -32000, message: `MCP request timed out after ${MCP_HTTP_TIMEOUT_MS / 1000}s` } };
      }
      throw err;
    }

    if (!response.ok) {
      throw await httpFailure(response, "Legacy SSE");
    }

    const jsonResp = (await response.json()) as JsonRpcResponse;
    return jsonResp;
  }

  async sendNotification(notification: JsonRpcNotification): Promise<void> {
    if (!this.connected || !this.messageEndpoint) return;

    await this.fetcher(this.messageEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...this.headers },
      body: JSON.stringify(notification),
    }, MCP_HTTP_TIMEOUT_MS);
  }

  isConnected(): boolean {
    return this.connected;
  }
}
