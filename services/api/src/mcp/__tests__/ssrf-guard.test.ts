import { test, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { isPrivateUrl, resolvePublicMcpAddress } from "../ssrf-guard.js";
import { fetchPublicMcp } from "../public-http.js";
import { trustedLocalImageUrl } from "../infographic-persist.js";

test("MCP rejects private, reserved and encoded addresses", () => {
  for (const address of [
    "http://127.0.0.1", "http://10.1.2.3", "http://172.16.0.1", "http://172.31.255.254",
    "http://192.168.0.1", "http://169.254.169.254", "http://100.64.0.1", "http://0.1.2.3",
    "http://224.0.0.1", "http://0x7f000001", "http://[::]", "http://[::1]", "http://[fc12::1]",
    "http://[fe90::1]", "http://[fec0::1]", "http://[::ffff:7f00:1]", "http://[64:ff9b::a00:1]",
    "http://localhost.", "http://service.localhost", "http://host.internal", "file:///etc/passwd",
    "https://user:password@example.com",
  ]) assert.equal(isPrivateUrl(new URL(address)), true, address);
  for (const address of ["https://example.com", "https://8.8.8.8", "https://[2606:4700:4700::1111]"])
    assert.equal(isPrivateUrl(new URL(address)), false, address);
});

test("MCP rejects mixed DNS answers and pins a validated public address", async () => {
  const url = new URL("https://example.com/mcp");
  const publicAddress = { address: "8.8.8.8", family: 4 };
  assert.deepEqual(await resolvePublicMcpAddress(url, async () => [publicAddress]), publicAddress);
  await assert.rejects(resolvePublicMcpAddress(url, async () => [publicAddress, { address: "169.254.169.254", family: 4 }]));
  await assert.rejects(resolvePublicMcpAddress(url, async () => [{ address: "::1", family: 6 }]));
  await assert.rejects(resolvePublicMcpAddress(url, async () => [{ address: "invalid", family: 4 }]));
  await assert.rejects(fetchPublicMcp("http://127.0.0.1/mcp", {}, 1000), /public HTTP/);
});

test("the built-in image exception only accepts the configured loopback job path", () => {
  assert.equal(trustedLocalImageUrl("http://localhost:3001/infographic-image/job_1", "job_1")?.href,
    "http://127.0.0.1:3001/infographic-image/job_1");
  for (const url of [
    "http://localhost:3002/infographic-image/job_1", "http://localhost:3001/admin",
    "http://localhost:3001/infographic-image/job_2", "http://localhost:3001/infographic-image/job_1?x=1",
    "http://169.254.169.254/infographic-image/job_1", "http://user@localhost:3001/infographic-image/job_1",
  ]) assert.equal(trustedLocalImageUrl(url, "job_1"), null, url);
  assert.equal(trustedLocalImageUrl("http://localhost:3001/infographic-image/job_1", "../job_1"), null);
});

test("MCP HTTP pins the checked address and rejects redirects", async () => {
  let status = 200;
  let pinned = "";
  const stub = mock.method(http, "request", ((target: URL, options: {
    lookup: (host: string, options: object, callback: (error: null, address: string, family: number) => void) => void;
  }, callback: (response: unknown) => void) => {
    assert.equal(target.hostname, "8.8.8.8");
    options.lookup(target.hostname, {}, (_error, address) => { pinned = address; });
    const request = new EventEmitter() as EventEmitter & { end: () => void };
    request.end = () => queueMicrotask(() => {
      const response = Object.assign(Readable.from([Buffer.from("hello")]), {
        statusCode: status, rawHeaders: ["content-type", "text/plain"],
      });
      callback(response);
    });
    return request;
  }) as typeof http.request);
  syncBuiltinESMExports();
  try {
    const response = await fetchPublicMcp("http://8.8.8.8/mcp", {}, 1000);
    assert.equal(await response.text(), "hello");
    assert.equal(pinned, "8.8.8.8");
    status = 302;
    await assert.rejects(fetchPublicMcp("http://8.8.8.8/mcp", {}, 1000), /redirects/);
  } finally { stub.mock.restore(); syncBuiltinESMExports(); }
});
