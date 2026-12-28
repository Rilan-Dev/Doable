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
test("chat timeline renders interleaved tools, results and accessible disclosures", {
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
    await page.waitForFunction(() => document.body.innerText.includes("Running"));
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
    const rows = await page.$$eval("#root > div > div", elements => elements.map(e => e.textContent));
    assert.equal(rows.length, 9);
    assert.match(rows[0], /Inspecting/);
    assert.match(rows[1], /read_file.*Finished/);
    assert.match(rows[2], /search.*MCP.*Failed/);
    assert.match(rows[3], /search.*Result failed/);
    assert.match(rows[4], /read_file.*Result/);
    assert.match(rows[5], /Updating navigation/);
    assert.match(rows[8], /Navigation is ready/);
    await page.setViewport({ width: 390, height: 844 });
    const summaries = await page.$$eval("summary", elements => elements.map(e => e.textContent));
    assert.ok(summaries.some(t => t.includes("View changes")));
    await page.evaluate(() => {
      const summary = [...document.querySelectorAll("summary")].find(e => e.textContent.includes("View changes"));
      summary.focus();
    });
    await page.keyboard.press("Enter");
    assert.equal(await page.$eval("details[open] pre", e => e.textContent.includes("+Home and Help")), true);
    assert.equal(await page.$eval("details[open] button", e => e.getAttribute("aria-label")), "Copy code");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
