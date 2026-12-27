import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, chmod, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { builtPreviewSourceFingerprint, createBuiltPreviewSpec, getBuiltPreviewStatus, setBuiltPreviewStatus, watchBuiltPreview, builtPreviewUpstreamPath } from "./built-preview.js";
import { createServer } from "node:net";

async function freePort() {
  const server = createServer();
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>(r => server.close(() => r()));
  return port;
}

for (const kind of ["vite", "next", "tanstack"] as const) {
  test(`built preview runs npm build and serves ${kind} output`, { skip: process.platform === "win32" }, async () => {
    const root = await mkdtemp(join(tmpdir(), "doable-preview-test-"));
    let child: ReturnType<typeof spawn> | undefined;
    try {
      await mkdir(join(root, "bin"), { recursive: true });
      await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { build: "fixture-build" } }));
      const npm = join(root, "bin", "npm");
      await writeFile(npm, `#!/usr/bin/env node
const fs=require("node:fs");
fs.writeFileSync("command.txt",process.argv.slice(2).join(" "));
if(process.env.FIXTURE_FAIL)process.exit(2);
if(process.env.FIXTURE_KIND==="tanstack"){
 fs.mkdirSync(".output/server",{recursive:true});
 fs.writeFileSync(".output/server/index.mjs", 'import http from "node:http";http.createServer((q,s)=>s.end("built tanstack")).listen(+process.env.PORT,process.env.HOST);');
}
`);
      await chmod(npm, 0o755);
      for (const name of ["vite", "next"]) {
        const dir = join(root, "node_modules", name);
        await mkdir(join(dir, name === "vite" ? "bin" : "dist/bin"), { recursive: true });
        await writeFile(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
        await writeFile(join(dir, name === "vite" ? "bin/vite.js" : "dist/bin/next"),
          `const http=require("node:http"),a=process.argv;
const port=+(a[a.indexOf(process.env.FIXTURE_KIND==="next"?"-p":"--port")+1]);
http.createServer((q,s)=>s.end("built ${name}")).listen(port,"127.0.0.1");`);
      }
      const port = await freePort();
      const ctx = { projectId: "test", projectPath: root, basePath: "/preview/test/", host: "127.0.0.1", port,
        env: { FIXTURE_KIND: kind } };
      const spec = createBuiltPreviewSpec(ctx, kind === "next" ? "next" : "vite", root, kind === "tanstack", 10000);
      assert.equal(spec.readinessSignal.kind, "log-substring");
      const patterns = spec.readinessSignal.kind === "log-substring" ? spec.readinessSignal.patterns : [];
      child = spawn(spec.command, spec.args, { cwd: root, env: { ...process.env, ...spec.env, PATH: join(root, "bin") + ":" + process.env.PATH }, stdio: "pipe" });
      const output: string[] = [];
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("preview timeout: " + output.join(""))), 15000);
        child!.stdout!.on("data", b => { output.push(String(b)); if (patterns.some(p => output.join("").includes(p))) { clearTimeout(timer); resolve(); } });
        child!.stderr!.on("data", b => output.push(String(b)));
        child!.once("exit", code => { clearTimeout(timer); reject(Error("early exit " + code + ": " + output.join(""))); });
      });
      assert.match(await readFile(join(root, "command.txt"), "utf8"), /^run build/);
      const response = await fetch(`http://127.0.0.1:${port}/preview/test/`);
      assert.equal(await response.text(), "built " + kind);
    } finally {
      if (child && child.exitCode === null) {
        child.kill("SIGTERM");
        await new Promise<void>(r => child!.once("close", () => r()));
      }
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("build status advances only on successful builds", () => {
  setBuiltPreviewStatus("test-status", "ready");
  const first = getBuiltPreviewStatus("test-status")!.version;
  setBuiltPreviewStatus("test-status", "building");
  setBuiltPreviewStatus("test-status", "failed");
  assert.equal(getBuiltPreviewStatus("test-status")!.version, first);
  setBuiltPreviewStatus("test-status", "ready");
  assert.equal(getBuiltPreviewStatus("test-status")!.version, first + 1);
});

test("TanStack public assets use the server root while routes retain the base", () => {
  assert.equal(builtPreviewUpstreamPath("test", "/preview/test/assets/app.js"), "/assets/app.js");
  assert.equal(builtPreviewUpstreamPath("test", "/preview/test/media/logo.png"), "/media/logo.png");
  assert.equal(builtPreviewUpstreamPath("test", "/preview/test/about"), "/preview/test/about");
  assert.equal(builtPreviewUpstreamPath("test", "/preview/test/_serverFn/abc"), "/preview/test/_serverFn/abc");
  assert.equal(builtPreviewUpstreamPath("test", "/preview/test/api/report.json"), "/preview/test/api/report.json");
});

test("source edits trigger a rebuild and generated output does not", { skip: process.platform !== "linux" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "orbin-preview-watch-"));
  await mkdir(join(root, "src"));
  await mkdir(join(root, "dist"));
  let changes = 0;
  const stop = watchBuiltPreview(root, () => { changes++; });
  try {
    await writeFile(join(root, "dist", "bundle.js"), "output");
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(changes, 0);
    await writeFile(join(root, "src", "app.js"), "source");
    await new Promise(r => setTimeout(r, 1700));
    assert.equal(changes, 1);
  } finally {
    stop();
    await rm(root, { recursive: true, force: true });
  }
});

test("rebuilds once for edits during a build and ignores identical writes", async () => {
  const root = await mkdtemp(join(tmpdir(), "orbin-preview-fingerprint-"));
  let stop = () => {};
  try {
    const file = join(root, "page.tsx");
    await writeFile(file, "before");
    const beforeBuild = builtPreviewSourceFingerprint(root);
    await writeFile(file, "after");
    let changes = 0;
    stop = watchBuiltPreview(root, () => { changes++; }, beforeBuild);
    await new Promise(r => setTimeout(r, 1700));
    assert.equal(changes, 1);
    stop();
    stop = watchBuiltPreview(root, () => { changes++; });
    await writeFile(file, "after");
    await new Promise(r => setTimeout(r, 1700));
    assert.equal(changes, 1);
  } finally { stop(); await rm(root, { recursive: true, force: true }); }
});
