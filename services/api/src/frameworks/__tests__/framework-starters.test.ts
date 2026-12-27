import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { runInNewContext } from "node:vm";
import { FRAMEWORK_CATALOG, filterFrameworkIds } from "../catalog.js";
import { initFrameworks } from "../init.js";
import { defaultRegistry } from "../registry.js";
import { getTemplate } from "../../templates/registry.js";
import { detectRuntime } from "../../projects/detect-runtime.js";
import { ensureCanonicalHmrConfig, ensureSourceAnnotationsPlugin } from "../../projects/vite-plugin-source-annotations.js";
import { getTanstackPreviewLocationSnippet } from "../../routes/preview-proxy/injected-scripts.js";

const cases = [
  ["vite-react", "blank", "Orbin Project"],
  ["nextjs-app", "nextjs-blank", "Orbin App"],
  ["vite-js", "vite-js-blank", "JavaScript starter"],
  ["tanstack-start", "tanstack-start-blank", "TanStack Start starter"],
  ["static-html", "static-html-blank", "Static HTML starter"],
] as const;

test("every configurable framework has a registered adapter and usable fallback", () => {
  initFrameworks();
  for (const { id } of FRAMEWORK_CATALOG) {
    const adapter = defaultRegistry.getAdapter(id);
    assert.equal(adapter.id, id);
    if (adapter.defaults.fallbackTemplateId) {
      assert.equal(getTemplate(adapter.defaults.fallbackTemplateId)?.framework_id, id);
    }
  }
  assert.deepEqual(filterFrameworkIds(["vite-js", "unknown", "vite-js", null]), ["vite-js"]);
});

function writeStarter(root: string, id: string) {
  const template = getTemplate(id);
  assert.ok(template);
  for (const [name, content] of Object.entries(template.codeFiles)) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

test("new starters detect their own framework", () => {
  for (const [framework, template] of cases) {
    const root = mkdtempSync(join(tmpdir(), "orbin-starter-"));
    try {
      writeStarter(root, template);
      assert.equal(detectRuntime(root)?.frameworkId, framework);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("TanStack preview hydration uses the canonical path", () => {
  const script = getTanstackPreviewLocationSnippet("test").replace(/^<script[^>]*>|<\/script>$/g, "");
  let replaced = "";
  const window = {
    location: { pathname: "/api/preview/test/about", search: "?x=1", hash: "#section" },
    history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => { replaced = url; } },
  };
  runInNewContext(script, { window });
  assert.equal(replaced, "/preview/test/about?x=1#section");
  window.location.pathname = "/preview/test/about";
  replaced = "";
  runInNewContext(script, { window });
  assert.equal(replaced, "");
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

async function stopStarter(child: ReturnType<typeof spawn> | undefined): Promise<void> {
  if (!child?.pid) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, "SIGTERM");
    else child.kill("SIGTERM");
  } catch { /* already stopped */ }
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 3000);
      child.once("close", () => { clearTimeout(timer); resolve(); });
    });
  }
  if (process.platform !== "win32") {
    try { process.kill(-child.pid, "SIGKILL"); } catch { /* group already stopped */ }
  }
}

// Opt in to real npm installs and builds with ORBIN_TEST_STARTERS=1.
test("starters install, serve under preview paths and build", {
  skip: process.env.ORBIN_TEST_STARTERS !== "1", timeout: 600_000,
}, async () => {
  initFrameworks();
  for (const [framework, template, expected] of cases) {
    if (process.env.ORBIN_TEST_FRAMEWORK && process.env.ORBIN_TEST_FRAMEWORK !== framework) continue;
    const root = mkdtempSync(join(tmpdir(), "orbin-live-starter-"));
    let child: ReturnType<typeof spawn> | undefined;
    let log = "";
    try {
      writeStarter(root, template);
      const adapter = defaultRegistry.getAdapter(framework);
      const ctx = { projectId: "test", projectPath: root, basePath: "/preview/test/", env: {} };
      await adapter.install(ctx);
      if (framework === "vite-react" || framework === "vite-js" || framework === "tanstack-start") {
        await ensureSourceAnnotationsPlugin(root);
        await ensureCanonicalHmrConfig(root, "test");
      }
      const port = await freePort();
      const spec = adapter.dev({ ...ctx, host: "127.0.0.1", port });
      child = spawn(spec.command, spec.args, { detached: process.platform !== "win32", cwd: spec.cwd, env: { ...process.env, ...spec.env, NODE_ENV: "development", ORBIN_BASE_PATH: ctx.basePath } });
      child.stdout?.on("data", (d: Buffer) => { log += d.toString(); });
      child.stderr?.on("data", (d: Buffer) => { log += d.toString(); });
      let html = "";
      let errors = 0;
      for (let i = 0; i < 120; i++) {
        try {
          const response = await fetch(spec.healthUrl!);
          if (response.ok) { html = await response.text(); break; }
          if (response.status >= 500 && ++errors >= 3) break;
        } catch { /* wait for server */ }
        if (child.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      assert.ok(html.includes(expected), framework + " preview failed: " + log.slice(-12000) + "\n" + html.slice(0, 500));
      await stopStarter(child);
      child = undefined;
      const build = adapter.build({ ...ctx, target: "production", basePath: "/" });
      execFileSync(build.command, build.args, { cwd: build.cwd, env: { ...process.env, ...build.env }, timeout: 240_000, stdio: "pipe", shell: process.platform === "win32" && build.command === "npx" });
      assert.ok(existsSync(join(root, build.outputDir)), framework + " build output missing");
    } finally {
      await stopStarter(child);
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
});
