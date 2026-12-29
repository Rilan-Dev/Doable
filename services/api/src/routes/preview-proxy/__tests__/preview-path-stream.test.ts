import test from "node:test";
import assert from "node:assert/strict";
import { makePreviewPathRewriteStream } from "../preview-path-stream.js";
import { getPreviewAssetBridge } from "../preview-asset-bridge.js";
import { getPreviewNavigationBridge } from "../preview-navigation-bridge.js";
import { runInNewContext } from "node:vm";

async function rewrite(html: string, chunkSize: number) {
  const bytes = new TextEncoder().encode(html);
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += chunkSize) controller.enqueue(bytes.slice(i, i + chunkSize));
      controller.close();
    },
  });
  return new Response(input.pipeThrough(makePreviewPathRewriteStream("test"))).text();
}

test("rewrites late HTML assets without modifying streamed flight scripts", async () => {
  const flight = '<script>self.__next_f.push([1, ' + JSON.stringify('href="/inside" ' + "x".repeat(100000) + " 🧭") + '])</script>';
  const html = '<html><head></head><body>' + flight + '<img src="/images/logo.png"><a href="/about">About</a></body></html>';
  const output = await rewrite(html, 257);
  assert.ok(output.includes(flight));
  assert.ok(output.includes('src="/preview/test/images/logo.png"'));
  assert.ok(output.includes('href="/preview/test/about"'));
});

test("handles split tags, comments, raw text and existing prefixes", async () => {
  const html = `<!-- <img src="/comment"> --><style>.x{content:'href="/style"'}</style><img title='text href="/fake"' src="/logo.png"><a href="/preview/test/already">x</a><a href="//cdn.example/x">cdn</a>`;
  const output = await rewrite(html, 1);
  assert.ok(output.includes('src="/comment"'));
  assert.ok(output.includes('href="/style"'));
  assert.ok(output.includes('href="/fake"'));
  assert.ok(output.includes('src="/preview/test/logo.png"'));
  assert.ok(output.includes('href="/preview/test/already"'));
  assert.ok(output.includes('href="//cdn.example/x"'));
});

test("rewrites inline CSS image URLs in HTML attributes", async () => {
  const html = '<div style="background-image:url(&quot;/hero.png&quot;),url(https://example.com/x)"></div>';
  const output = await rewrite(html, 3);
  assert.ok(output.includes('url(&quot;/preview/test/hero.png&quot;)'));
  assert.ok(output.includes('url(https://example.com/x)'));
});

test("normalizes dynamically added image and style URLs idempotently", () => {
  let callback: (records: unknown[]) => void = () => {};
  const attrs: Record<string, string> = { src: "/logo.png", style: "background:url('/hero.png')" };
  const element = {
    nodeType: 1,
    matches: (s: string) => s === "img[src]",
    getAttribute: (s: string) => attrs[s] ?? null,
    hasAttribute: (s: string) => s in attrs,
    setAttribute: (s: string, v: string) => { attrs[s] = v; },
    querySelectorAll: () => [],
  };
  const script = getPreviewAssetBridge("test").replace(/^<script[^>]*>|<\/script>$/g, "");
  runInNewContext(script, {
    document: { documentElement: {} },
    MutationObserver: class {
      constructor(cb: typeof callback) { callback = cb; }
      observe() {}
    },
  });
  callback([{ type: "childList", addedNodes: [element] }]);
  callback([{ type: "attributes", target: element }]);
  assert.equal(attrs.src, "/preview/test/logo.png");
  assert.equal(attrs.style, "background:url('/preview/test/hero.png')");
});

test("keeps client-rendered links and history navigation inside the preview", () => {
  let callback: (records: unknown[]) => void = () => {};
  const attrs: Record<string, string> = { href: "/help?from=nav#details" };
  const link = {
    nodeType: 1,
    matches: (selector: string) => selector === "a[href],area[href]",
    getAttribute: (name: string) => attrs[name] ?? null,
    hasAttribute: (name: string) => name in attrs,
    setAttribute: (name: string, value: string) => { attrs[name] = value; },
    querySelectorAll: () => [],
  };
  const calls: string[] = [];
  const history = {
    pushState: (_state: unknown, _title: string, url: string) => { calls.push(url); },
    replaceState: (_state: unknown, _title: string, url: string) => { calls.push(url); },
  };
  const script = getPreviewNavigationBridge("test").replace(/^<script[^>]*>|<\/script>$/g, "");
  runInNewContext(script, {
    window: { history, location: { origin: "https://example.test" } },
    document: { documentElement: {}, addEventListener() {} },
    MutationObserver: class {
      constructor(cb: typeof callback) { callback = cb; }
      observe() {}
    },
  });
  callback([{ type: "childList", addedNodes: [link] }]);
  assert.equal(attrs.href, "/preview/test/help?from=nav#details");
  callback([{ type: "attributes", target: link }]);
  assert.equal(attrs.href, "/preview/test/help?from=nav#details");
  history.pushState(null, "", "/help?from=router#details");
  history.replaceState(null, "", "/preview/test/settings");
  history.pushState(null, "", "//example.org/outside");
  assert.deepEqual(calls, ["/preview/test/help?from=router#details", "/preview/test/settings", "//example.org/outside"]);
});
