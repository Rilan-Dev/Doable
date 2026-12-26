import type { FrameworkAdapter } from "../types.js";
import type { DevContext } from "../context.js";
import { viteReactAdapter } from "./vite-react.js";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// Run in a separate supervised process, with the same port and proxy prefix as other adapters.
const serverSource = `
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const [rootArg, host, port, prefix] = process.argv.slice(1);
const root = fs.realpathSync(rootArg);
const types = {".html":"text/html", ".css":"text/css", ".js":"text/javascript", ".mjs":"text/javascript", ".json":"application/json", ".svg":"image/svg+xml", ".png":"image/png", ".jpg":"image/jpeg", ".ico":"image/x-icon", ".woff2":"font/woff2"};
http.createServer((req,res) => {
  try {
    let url = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (!url.startsWith(prefix)) { res.writeHead(404).end(); return; }
    let file = path.resolve(root, "." + "/" + url.slice(prefix.length));
    if (fs.statSync(file).isDirectory()) file = path.join(file,"index.html");
    file = fs.realpathSync(file);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    if (path.relative(root,file).split(path.sep).some(p=>p.startsWith("."))) { res.writeHead(403).end(); return; }
    res.setHeader("Content-Type",types[path.extname(file)] || "application/octet-stream");
    fs.createReadStream(file).on("error",()=>res.destroy()).pipe(res);
  } catch { res.writeHead(404).end(); }
}).listen(Number(port),host,()=>console.log("Static server ready"));
`;

export const staticHtmlAdapter: FrameworkAdapter = {
  ...viteReactAdapter, id: "static-html", family: "static", displayName: "Static HTML",
  requiredBuildTool: undefined,
  capabilities: new Set(["static-spa", "build-emits-static-only"]),
  defaults: { requiredFiles: ["index.html"], criticalFiles: ["index.html"], listIgnore: [".git","node_modules"],
    lockedConfigFiles: [], fallbackTemplateId: "static-html-blank", devReadinessTimeoutMs: 15000, buildTimeoutMs: 15000 },
  async scaffold(ctx) {
    for (const [rel, content] of Object.entries(ctx.templateFiles)) {
      const target = join(ctx.projectPath, rel);
      await mkdir(dirname(target), { recursive: true }); await writeFile(target, content);
    }
    return { filesWritten: Object.keys(ctx.templateFiles) };
  },
  async install() { return { durationMs: 0, log: "" }; },
  dev(ctx: DevContext) {
    return { command: process.execPath, args: ["-e",serverSource,ctx.projectPath,ctx.host,String(ctx.port),ctx.basePath],
      cwd: ctx.projectPath, env: ctx.env, readinessSignal: { kind: "log-substring", patterns: ["Static server ready"] },
      healthUrl: `http://${ctx.host}:${ctx.port}${ctx.basePath}` };
  },
  build(ctx) {
    // Copy the public files without recursively copying the output or private metadata.
    const copy = `const fs = require("node:fs"), path = require("node:path");
fs.mkdirSync("dist", {recursive:true});
for (const name of fs.readdirSync(".")) {
  if (name === "dist" || name === "node_modules" || name.startsWith(".")) continue;
  fs.cpSync(name, path.join("dist", name), {recursive:true, dereference:false});
}`;
    return { command: process.execPath, args: ["-e", copy], cwd: ctx.projectPath,
      env: ctx.env, outputDir: "dist" };
  },
};
