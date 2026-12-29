import test from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import { makeInjectionStream } from "../injection-stream.js";

async function inject(chunks: string[], tasks: Parameters<typeof makeInjectionStream>[0]) {
  const encoder = new TextEncoder();
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(input.pipeThrough(makeInjectionStream(tasks))).text();
}

test("large streamed Next flight scripts remain valid across the buffer limit", async () => {
  const payload = JSON.stringify("x".repeat(100_000) + " 🧭");
  const flight = `<script>self.__next_f.push([1,${payload}])</script>`;
  const html = "<html><head></head><body>" + flight + "</body></html>";
  const output = await inject([
    html.slice(0, 20000), html.slice(20000, 80000), html.slice(80000),
  ], [
    { patterns: [{ regex: /<head>/i, insertBefore: false }], snippet: "<script>window.bridge=1</script>" },
    { patterns: [{ regex: /<\/body>/i, insertBefore: true }], snippet: "" },
  ]);
  assert.ok(output.includes(flight));
  const scripts = [...output.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  for (const match of scripts) assert.doesNotThrow(() => new Script(match[1]));
});

test("missing markers never inject markup into an arbitrary script boundary", async () => {
  const html = "<script>const value=" + JSON.stringify("x".repeat(90000)) + "</script>";
  const output = await inject([html.slice(0, 70000), html.slice(70000)], [
    { patterns: [{ regex: /<\/body>/i, insertBefore: true }], snippet: "<script>bridge()</script>" },
  ]);
  assert.equal(output, html);
});

test("normal markers still receive snippets in order", async () => {
  const output = await inject(["<html><he", "ad></head><body>Hi</body></html>"], [
    { patterns: [{ regex: /<head>/i, insertBefore: false }], snippet: "HEAD" },
    { patterns: [{ regex: /<\/body>/i, insertBefore: true }], snippet: "END" },
  ]);
  assert.equal(output, "<html><head>HEAD</head><body>HiEND</body></html>");
});
