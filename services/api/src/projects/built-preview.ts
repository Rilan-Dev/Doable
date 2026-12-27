import { existsSync, lstatSync, readFileSync, readdirSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { DevContext, DevSpec } from "../frameworks/types.js";
import { TANSTACK_NODE_SERVER_ENTRY } from "../deploy/tanstack-node-server-entry.js";
import { nextPreviewFlags } from "./next-preview-workspace.js";

// The supervisor runs inside the same project sandbox as the preview server.
// It never falls back to a development server when a build fails.
const PREVIEW_READY = "Orbin build preview ready";
const SUPERVISOR = String.raw`
const { spawn } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { dirname, join } = require("node:path");
const net = require("node:net");
const cfg = JSON.parse(process.argv[1]);
const req = createRequire(join(process.cwd(), "package.json"));
const env = { ...process.env, NODE_ENV: "production", HOST: cfg.host, PORT: String(cfg.port),
  ORBIN_BASE_PATH: cfg.base, NEXT_TELEMETRY_DISABLED: "1",
  ...(cfg.tanstack ? { NITRO_PRESET: "node-server", NITRO_OUTPUT_DIR: ".output",
    ...(cfg.cmsNodePreview ? { CMS_LOCAL_NODE_PREVIEW: "1" } : {}) } : {}) };
let child, stopping = false, timer;
function stop(code) {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  if (child && child.pid) {
    try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM"); } catch {}
  }
  process.exit(code);
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));
function launch(cmd, args, options = {}) {
  child = spawn(cmd, args, { cwd: process.cwd(), env, stdio: "inherit",
    detached: process.platform !== "win32", shell: process.platform === "win32" && cmd === "npm", ...options });
  child.once("error", err => { console.error("[Preview build] " + err.message); stop(1); });
  return child;
}
function tool(name) {
  const manifest = req.resolve(name + "/package.json");
  return join(dirname(manifest), name === "next" ? "dist/bin/next" : "bin/vite.js");
}
function waitForPort() {
  const socket = net.connect({ host: cfg.host, port: cfg.port });
  socket.once("connect", () => { socket.destroy(); console.log("${PREVIEW_READY}"); });
  socket.once("error", () => { socket.destroy(); if (!stopping) setTimeout(waitForPort, 200); });
}
try {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  if (!manifest.scripts || !manifest.scripts.build) throw Error("Missing npm build script in package.json");
  // The preview workspace links node_modules outside the Next project root.
  // Next 16's default Turbopack rejects that layout, so use webpack there.
  const flags = cfg.kind === "vite" ? ["--", "--base=" + cfg.base]
    : cfg.nextFlags.length ? ["--", ...cfg.nextFlags] : [];
  console.log("[Preview build] npm run build" + (flags.length ? " " + flags.join(" ") : ""));
  const build = launch("npm", ["run", "build", ...flags]);
  timer = setTimeout(() => { console.error("[Preview build] Build timed out"); stop(1); }, cfg.timeout);
  build.once("exit", code => {
    clearTimeout(timer);
    if (stopping) return;
    if (code !== 0) { console.error("[Preview build] Build failed"); stop(code || 1); return; }
    try {
      if (cfg.tanstack && existsSync(".output/server/index.mjs")) {
        launch(process.execPath, [".output/server/index.mjs"]);
      } else if (cfg.tanstack && existsSync("dist/server/server.js")) {
        launch(process.execPath, ["--input-type=module", "-e", cfg.tanstackEntry]);
      } else if (cfg.kind === "next") {
        launch(process.execPath, [tool("next"), "start", "-H", cfg.host, "-p", String(cfg.port)]);
      } else if (cfg.tanstack) {
        throw Error("TanStack build did not emit a Node server");
      } else {
        launch(process.execPath, [tool("vite"), "preview", "--host", cfg.host, "--port", String(cfg.port), "--strictPort", "--base", cfg.base]);
      }
      child.once("exit", code => { if (!stopping) { console.error("[Preview build] Server exited"); stop(code || 1); } });
      waitForPort();
    } catch (err) { console.error("[Preview build] " + err.message); stop(1); }
  });
} catch (err) { console.error("[Preview build] " + err.message); stop(1); }
`;

export function createBuiltPreviewSpec(
  ctx: DevContext,
  kind: "vite" | "next",
  cwd: string,
  tanstack: boolean,
  timeout: number,
): DevSpec {
  return {
    command: process.execPath,
    args: ["-e", SUPERVISOR, JSON.stringify({
      kind, tanstack, host: ctx.host, port: ctx.port, base: ctx.basePath,
      timeout,
      nextFlags: kind === "next" ? nextPreviewFlags(cwd) : [],
      // Some imported Lovable configurations explicitly select Cloudflare
      // unless their documented local Node preview flag is enabled.
      cmsNodePreview: tanstack && ["vite.config.ts", "vite.config.js", "vite.config.mjs"].some(
        name => existsSync(join(cwd, name)) && readFileSync(join(cwd, name), "utf8").includes("CMS_LOCAL_NODE_PREVIEW"),
      ),
      tanstackEntry: tanstack ? TANSTACK_NODE_SERVER_ENTRY.replace(
        'import handlerMod from "./dist/server/server.js";',
        'const handlerMod = (await import(new URL("./dist/server/server.js", import.meta.url))).default;',
      ) : "",
    })],
    cwd,
    env: { ...ctx.env, NODE_ENV: "production", FORCE_COLOR: "0" },
    readinessSignal: { kind: "log-substring", patterns: [PREVIEW_READY] },
    healthUrl: `http://${ctx.host}:${ctx.port}${ctx.basePath}`,
  };
}

const ignored = new Set([
  "node_modules", ".git", ".next", ".output", "dist", "dist-server", "build",
  ".doable", ".doable-next-preview", ".orbin", ".orbin-next-preview", ".vite", ".turbo", "coverage",
  "routeTree.gen.ts", "next-env.d.ts", "tsconfig.tsbuildinfo", "vite.config.platform.mjs",
]);

type PreviewBuildStatus = { version: number; phase: "building" | "ready" | "failed"; tanstack: boolean };
const buildStatuses = new Map<string, PreviewBuildStatus>();
const recoveryWatchers = new Map<string, () => void>();
export function clearBuiltPreviewRecovery(id: string) {
  recoveryWatchers.get(id)?.();
  recoveryWatchers.delete(id);
}
export function watchBuiltPreviewRecovery(id: string, root: string, retry: () => void) {
  clearBuiltPreviewRecovery(id);
  recoveryWatchers.set(id, watchBuiltPreview(root, () => {
    clearBuiltPreviewRecovery(id);
    retry();
  }));
}
export function getBuiltPreviewStatus(id: string) { return buildStatuses.get(id); }
export function builtPreviewUpstreamPath(id: string, path: string): string {
  const prefix = `/preview/${id}`;
  const relative = path.startsWith(prefix + "/") ? path.slice(prefix.length) : "";
  const publicFile = relative.startsWith("/assets/") ||
    (relative.length > 0 && !relative.startsWith("/_serverFn/") &&
      !relative.startsWith("/api/") && /\.[a-z0-9]{2,8}$/i.test(relative));
  return publicFile ? relative : path;
}
export function setBuiltPreviewStatus(id: string, phase: PreviewBuildStatus["phase"], tanstack?: boolean) {
  const previous = buildStatuses.get(id);
  buildStatuses.set(id, {
    version: phase === "ready" ? (previous?.version ?? 0) + 1 : previous?.version ?? 0,
    phase,
    tanstack: tanstack ?? previous?.tanstack ?? false,
  });
}

/** Reload only after a new build is ready. Failed builds leave the last page visible. */
export function builtPreviewReloadScript(id: string, version: number): string {
  return `<script>(function(){
    var version=${version}, banner;
    setInterval(function(){
      if(document.hidden) return;
      fetch("/preview/${id}/__orbin_build_status",{cache:"no-store"})
        .then(function(r){return r.ok?r.json():null;})
        .then(function(s){
          if(!s) return;
          if(s.phase==="ready" && s.version!==version){window.location.reload();return;}
          if(s.phase==="failed" && !banner && document.body){
            banner=document.createElement("div");
            banner.textContent="Preview build failed. Edit the source to retry.";
            banner.style.cssText="position:fixed;bottom:12px;right:12px;z-index:2147483647;background:#991b1b;color:white;padding:10px;border:0;border-radius:6px;cursor:pointer";
            document.body.appendChild(banner);
          }
        }).catch(function(){});
    },3000);
  })();</script>`;
}

/** Content identity excludes generated output and ignores timestamp-only writes. */
type SourceFingerprintCache = Map<string, { size: number; mtime: number; inode: number; digest: string }>;
export function builtPreviewSourceFingerprint(root: string, cache: SourceFingerprintCache = new Map()): string {
  const hash = createHash("sha256");
  const seen = new Set<string>();
  function visit(dir: string, prefix: string): void {
    let names: string[];
    try { names = readdirSync(dir).sort(); } catch { return; }
    for (const name of names) {
      if (ignored.has(name) || name.endsWith(".tsbuildinfo")) continue;
      const path = join(dir, name), rel = join(prefix, name);
      try {
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) visit(path, rel);
        else if (stat.isFile()) {
          seen.add(path);
          let entry = cache.get(path);
          if (!entry || entry.size !== stat.size || entry.mtime !== stat.mtimeMs || entry.inode !== stat.ino) {
            const content = stat.size <= 2 * 1024 * 1024
              ? readFileSync(path) : `${stat.size}:${stat.mtimeMs}`;
            entry = { size: stat.size, mtime: stat.mtimeMs, inode: stat.ino,
              digest: createHash("sha256").update(content).digest("hex") };
            cache.set(path, entry);
          }
          hash.update(rel).update("\0").update(entry.digest).update("\0");
        }
      } catch { /* A concurrent rename will be picked up on the next scan. */ }
    }
  }
  visit(root, "");
  for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path);
  return hash.digest("hex");
}

/** Watch source changes only. Build output must never trigger another build. */
export function watchBuiltPreview(root: string, onChange: () => void, initialFingerprint?: string): () => void {
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let fingerprint = initialFingerprint ?? builtPreviewSourceFingerprint(root);
  const cache: SourceFingerprintCache = new Map();
  let stopped = false;
  const watchers = new Map<string, FSWatcher>();
  const scan = () => {
    if (stopped) return;
    const next = builtPreviewSourceFingerprint(root, cache);
    if (next === fingerprint) return;
    fingerprint = next;
    stop();
    onChange();
  };
  const schedule = () => {
    if (stopped) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(scan, 1200);
  };
  const changed = (filename: string) => {
    const parts = filename.split(/[\\/]/);
    if (parts.some(part => ignored.has(part) || part.endsWith(".tsbuildinfo"))) return;
    schedule();
  };
  const watchDirectory = (name: string) => {
    if (ignored.has(name) || watchers.has(name)) return;
    const dir = join(root, name);
    try {
      const stat = lstatSync(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return;
      const watcher = watch(dir, { recursive: true }, (_event, file) => {
        if (file) changed(join(name, String(file)));
      });
      watchers.set(name, watcher);
    } catch { /* Root watcher still observes top-level changes. */ }
  };
  try {
    // Avoid recursively watching node_modules and build output.
    for (const name of readdirSync(root)) watchDirectory(name);
    watchers.set("", watch(root, (_event, file) => {
      if (!file) return;
      const name = String(file);
      if (ignored.has(name)) return;
      watchDirectory(name);
      changed(name);
    }));
  } catch (err) {
    console.warn("[Preview build] Source watcher unavailable:", err instanceof Error ? err.message : err);
  }
  // Catch missed filesystem events and edits made while a build was running.
  const poll = setInterval(scan, 10000);
  poll.unref();
  function stop() {
    stopped = true;
    if (debounce) clearTimeout(debounce);
    clearInterval(poll);
    watchers.forEach(w => w.close());
  }
  schedule();
  return stop;
}
