import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { LegacySseTransport, StreamableHttpTransport } from "../transport-http.js";
import { StdioTransport } from "../transport-stdio.js";
import { ConnectorManager, McpToolOutcomeUnknownError } from "../connector-manager.js";
import type { McpConnectorConfig, JsonRpcRequest } from "../types.js";
import type { McpClient } from "../client.js";

const secret = "fixture-private-value";
const request: JsonRpcRequest = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { value: secret } };

test("MCP transports do not log credentials, arguments, results or stderr", async () => {
  const logs: string[] = [];
  const log = mock.method(console, "log", (...args: unknown[]) => { logs.push(String(args)); });
  const error = mock.method(console, "error", (...args: unknown[]) => { logs.push(String(args)); });
  let calls = 0;
  const fetcher = async (_url: string, init: RequestInit) => {
    if (!init.method) return new Response('data: {"endpoint":"https://example.com/messages"}');
    calls++;
    assert.equal((init.headers as Record<string, string>).Authorization, "Bearer " + secret);
    assert.ok(String(init.body).includes(secret));
    if (calls === 2) return Response.json({ error: { data: { loginUrl: "https://example.com/login", token: secret } } }, { status: 401 });
    return Response.json({ jsonrpc: "2.0", id: 1, result: { value: secret } });
  };
  const http = new StreamableHttpTransport("https://example.com/mcp", { Authorization: "Bearer " + secret }, fetcher);
  const sse = new LegacySseTransport("https://example.com/sse", { Authorization: "Bearer " + secret }, fetcher);
  const stdio = new StdioTransport(process.execPath, ["-e", `
    process.stderr.write(process.env.TEST_SECRET);
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const request = JSON.parse(line);
      process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:request.id,result:{value:process.env.TEST_SECRET}}) + "\\n");
    });
  `], { TEST_SECRET: secret });
  try {
    await http.connect();
    assert.ok(JSON.stringify(await http.sendRequest(request)).includes(secret));
    await assert.rejects(http.sendRequest(request), (err: Error & { httpStatus?: number; loginUrl?: string }) => {
      assert.equal(err.httpStatus, 401);
      assert.equal(err.loginUrl, "https://example.com/login");
      assert.ok(!err.message.includes(secret));
      return true;
    });
    await sse.connect();
    assert.ok(JSON.stringify(await sse.sendRequest(request)).includes(secret));
    await stdio.connect();
    const result = await Promise.race([
      stdio.sendRequest(request),
      new Promise<never>((_, reject) => {
        const timeout = setTimeout(() => reject(new Error("stdio test timed out")), 4000);
        timeout.unref();
      }),
    ]);
    assert.ok(JSON.stringify(result).includes(secret));
    assert.ok(!logs.join("\n").includes(secret));
  } finally {
    await Promise.all([http.disconnect(), sse.disconnect(), stdio.disconnect()]);
    log.mock.restore(); error.mock.restore();
  }
});

test("a failed tool response never replays the tool after reconnect", async () => {
  const manager = new ConnectorManager();
  const config = { id: "connector", name: "test", authType: "oauth2" } as McpConnectorConfig;
  try {
    for (const status of [401, 404]) {
      let calls = 0;
      manager.getClient = async () => ({
        callTool: async () => { calls++; throw Object.assign(new Error("upstream"), { httpStatus: status }); },
      }) as unknown as McpClient;
      await assert.rejects(manager.callTool(config, "write", { value: secret }), McpToolOutcomeUnknownError);
      assert.equal(calls, 1);
    }
  } finally { await manager.shutdown(); }
});

test("legacy SSE cannot redirect credentials to a different origin", async () => {
  let calls = 0;
  const transport = new LegacySseTransport("https://example.com/sse", { Authorization: "Bearer " + secret }, async () => {
    calls++;
    return new Response("event: endpoint\ndata: https://other.example/messages\n");
  });
  await assert.rejects(transport.connect(), /same origin/);
  assert.equal(calls, 1);
});
