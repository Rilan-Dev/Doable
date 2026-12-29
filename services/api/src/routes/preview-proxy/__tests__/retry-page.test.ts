import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { RETRY_HTML, ERROR_CAPTURE_SNIPPET } from "../injected-scripts.js";

function script(html: string): string {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match);
  return match[1];
}

test("unavailable preview polls without navigating and stops after a bounded number of attempts", async () => {
  const timers: Array<() => void> = [];
  const status = { textContent: "" };
  const retry = { hidden: true, addEventListener() {} };
  let navigations = 0;
  let probes = 0;
  runInNewContext(script(RETRY_HTML), {
    document: { getElementById: (id: string) => id === "status" ? status : retry },
    window: { location: { href: "https://example.test/preview/id/", replace: () => navigations++, reload: () => navigations++ } },
    setTimeout: (fn: () => void) => timers.push(fn),
    fetch: async () => { probes++; return { ok: false, headers: { get: () => "text/html" } }; },
  });
  while (timers.length) {
    timers.shift()!();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(probes, 12);
  assert.equal(navigations, 0);
  assert.equal(retry.hidden, false);
  assert.match(status.textContent, /longer than expected/);
});

test("healthy preview navigates once after a successful probe", async () => {
  const timers: Array<() => void> = [];
  let navigations = 0;
  runInNewContext(script(RETRY_HTML), {
    document: { getElementById: () => ({ addEventListener() {} }) },
    window: { location: { href: "https://example.test/preview/id/", replace: () => navigations++ } },
    setTimeout: (fn: () => void) => timers.push(fn),
    fetch: async () => ({ ok: true, headers: { get: () => "text/html" } }),
  });
  timers.shift()!();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(navigations, 1);
  assert.equal(timers.length, 0);
});

test("error capture leaves WebSocket lifecycle and navigation to the application", () => {
  assert.doesNotMatch(ERROR_CAPTURE_SNIPPET, /window\.WebSocket\s*=/);
  assert.equal((ERROR_CAPTURE_SNIPPET.match(/window\.location\.reload\(/g) ?? []).length, 1);
  assert.match(ERROR_CAPTURE_SNIPPET, /doable-refresh/);
});

test("loading a preview never schedules a reload or replaces WebSocket", () => {
  const handlers: Record<string, (event?: unknown) => void> = {};
  const timers: unknown[] = [];
  let reloads = 0;
  const websocket = function WebSocket() {};
  const window = {
    WebSocket: websocket,
    location: { reload: () => reloads++ },
    parent: { postMessage() {} },
    addEventListener: (name: string, handler: (event?: unknown) => void) => { handlers[name] = handler; },
  };
  runInNewContext(script(ERROR_CAPTURE_SNIPPET), {
    window,
    document: { documentElement: {} },
    console: { error() {} },
    MutationObserver: class { observe() {} },
    setTimeout: (fn: unknown) => timers.push(fn),
    clearTimeout() {},
  });
  handlers.load();
  assert.equal(window.WebSocket, websocket);
  assert.equal(timers.length, 0);
  assert.equal(reloads, 0);
  handlers.message({ data: { type: "orbin-refresh" } });
  assert.equal(reloads, 1);
});
