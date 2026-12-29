import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import puppeteer from "puppeteer";

const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
const chromium = process.env.ORBIN_CHROMIUM;

// Exercise the actual React timeline in a browser with a synthetic event stream.
// A live provider run is a separate integration gate.
test("chat timeline pairs tools and preserves text order with accessible disclosures", {
  skip: !chromium ? "Set ORBIN_CHROMIUM to a Chromium executable" : false,
  timeout: 60_000,
}, async () => {
  const web = resolve(root, "apps/web");
  const bundle = await build({
    stdin: {
      contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { AgentTimeline } from "./src/modules/editor/chat/agent-timeline";
        const root = createRoot(document.getElementById("root"));
        window.renderTimeline = (parts, streaming) => root.render(<AgentTimeline parts={parts} streaming={streaming} />);
      `,
      resolveDir: web,
      loader: "tsx",
    },
    tsconfig: resolve(web, "tsconfig.json"),
    bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', process: '{"env":{}}' },
  });
  const browser = await puppeteer.launch({ executablePath: chromium, headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
    await page.setViewport({ width: 1280, height: 800 });
    await page.setContent('<!doctype html><html><body><main id="root"></main></body></html>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    assert.deepEqual(errors, [], "The browser bundle must initialize without errors");
    const initial = [
      { seq: 1, at: 1, type: "text", data: "Inspecting the project." },
      { seq: 2, at: 2, type: "tool_call", data: { name: "read_file", toolCallId: "a", input: { path: "src/app.tsx" } } },
      { seq: 3, at: 3, type: "tool_call", data: { name: "search", toolCallId: "b", serverName: "docs", input: { query: "navigation" } } },
    ];
    await page.evaluate(parts => window.renderTimeline(parts, true), initial);
    await page.waitForFunction(() => document.querySelector('[data-agent-group="tools"]') && document.querySelector('svg.animate-spin'));
    const complete = [...initial,
      { seq: 4, at: 4, type: "tool_result", data: { name: "search", toolCallId: "b", success: false, output: "Search failed" } },
      { seq: 5, at: 5, type: "tool_result", data: { name: "read_file", toolCallId: "a", success: true, output: "x".repeat(20000) } },
      { seq: 6, at: 6, type: "text", data: "Updating navigation." },
      { seq: 7, at: 7, type: "tool_call", data: { name: "edit_file", toolCallId: "c", input: { old_string: "Home", new_string: "Home and Help" } } },
      { seq: 8, at: 8, type: "tool_result", data: { name: "edit_file", toolCallId: "c", success: true } },
      { seq: 9, at: 9, type: "text", data: "Navigation is ready." },
    ];
    await page.evaluate(parts => window.renderTimeline(parts, false), complete);
    await page.waitForFunction(() => document.body.innerText.includes("Navigation is ready."));
    const rows = await page.$$eval("[data-agent-part]", elements => elements.map(e => ({
      type: e.getAttribute("data-agent-part"), seq: e.getAttribute("data-agent-seq"), result: e.getAttribute("data-agent-result-seq"),
    })));
    assert.deepEqual(rows.map(r => [r.type, r.seq, r.result]), [
      ["text", "1", null], ["tool_call", "2", "5"], ["tool_call", "3", "4"],
      ["text", "6", null], ["tool_call", "7", "8"], ["text", "9", null],
    ]);
    assert.equal(await page.$eval('[data-agent-group="tools"]', e => e.open), false, "completed tool groups start collapsed");
    assert.match(await page.$eval('[data-agent-group="tools"] > summary', e => e.textContent), /Read 1 file.*used docs.*1 failed/);
    await page.click('[data-agent-group="tools"] > summary');
    assert.equal(await page.$eval('[data-agent-group="tools"]', e => e.open), true);
    await page.click('[data-agent-group="tools"] > summary');
    assert.equal(await page.$eval('[data-agent-group="tools"]', e => e.open), false);
    await page.click('[data-agent-group="tools"] > summary');
    await page.click('[data-agent-seq="3"] > summary');
    assert.equal(await page.$eval('[data-agent-seq="3"]', e => e.open), true);
    assert.equal(await page.$eval('[data-agent-seq="3"]', e => [...e.querySelectorAll("pre")].some(p => p.textContent.includes("Search failed"))), true);
    await page.setViewport({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('[data-agent-seq="7"] > summary'));
    await page.evaluate(() => {
      const summary = document.querySelector('[data-agent-seq="7"] > summary');
      summary.focus();
    });
    await page.keyboard.press("Enter");
    assert.equal(await page.$eval('[data-agent-seq="7"] pre', e => e.textContent.includes("+Home and Help")), true);
    assert.equal(await page.$eval('[data-agent-seq="7"] button', e => e.getAttribute("aria-label")), "Copy code");
    // A result arriving after text stays at the point it was received.
    await page.evaluate(() => window.renderTimeline([
      { seq: 1, at: 1, type: "tool_call", data: { name: "read_file", toolCallId: "late" } },
      { seq: 2, at: 2, type: "text", data: "Waiting for " },
      { seq: 3, at: 3, type: "text", data: "the result." },
      { seq: 4, at: 4, type: "tool_result", data: { name: "read_file", toolCallId: "late", success: true, output: "done" } },
    ], false));
    await page.waitForFunction(() => document.body.innerText.includes("Waiting for the result."));
    assert.deepEqual(await page.$$eval('[data-agent-part]', es => es.map(e => e.getAttribute('data-agent-part'))),
      ["tool_call", "text", "tool_result"]);
    assert.deepEqual(errors, []);
    // Markdown is semantic and safe in both streamed and restored text.
    await page.evaluate(() => window.renderTimeline([{ seq: 1, at: 1, type: "text", data: [
      "# Release notes", "", "A **bold** word and `inline` code.", "",
      "- [x] Verified", "- [ ] Pending", "", "| Name | Status |", "| --- | --- |", "| Web | Ready |", "",
      "> A quoted note", "", "```json", '{"ready":true}', "```", "",
      "[Docs](https://example.com) [unsafe](javascript:alert(1))", "<script>window.injected = true</script>",
    ].join("\n") }], false));
    await page.waitForSelector(".prose-chat h1");
    assert.equal(await page.$eval(".prose-chat h1", e => e.textContent), "Release notes");
    assert.equal(await page.$eval(".prose-chat strong", e => e.textContent), "bold");
    assert.equal(await page.$eval(".prose-chat table td", e => e.textContent), "Web");
    assert.equal(await page.$$eval(".prose-chat input[type=checkbox]", es => es.length), 2);
    assert.equal(await page.$eval(".prose-chat blockquote", e => e.textContent.trim()), "A quoted note");
    assert.equal(await page.$eval(".prose-chat pre code", e => e.textContent), '{"ready":true}');
    assert.equal(await page.$eval('.prose-chat a[href="https://example.com"]', e => e.getAttribute("rel")), "noopener noreferrer");
    assert.equal(await page.evaluate(() => !!window.injected || !!document.querySelector('.prose-chat a[href^="javascript:"]')), false);
  } finally { await browser.close(); }
});
