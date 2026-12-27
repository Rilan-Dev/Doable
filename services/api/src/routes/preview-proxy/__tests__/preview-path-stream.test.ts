import test from "node:test";
import assert from "node:assert/strict";
import { makePreviewPathRewriteStream } from "../preview-path-stream.js";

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
