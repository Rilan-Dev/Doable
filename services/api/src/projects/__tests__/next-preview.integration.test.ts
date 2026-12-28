import { it } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { createServer as createHttpServer, request } from "node:http";
import { prepareNextPreview, syncNextPreviewFile, watchNextPreview, nextPreviewFlags } from "../next-preview-workspace.js";
import { builtPreviewReloadScript, builtPreviewSourceFingerprint, createBuiltPreviewSpec, getBuiltPreviewStatus, setBuiltPreviewStatus, watchBuiltPreview } from "../built-preview.js";

const modules = process.env.ORBIN_NEXT_SMOKE_MODULES;
const chromium = process.env.ORBIN_CHROMIUM;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function closeChild(child?: ChildProcess): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 5000);
    child.once("close", () => { clearTimeout(timer); resolve(); });
    if (process.platform === "win32" && child.pid) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else child.kill("SIGTERM");
  });
}

// Chrome's crash handler can briefly retain files on Windows. Keep its profile
// outside the source fixture and clean it up separately after shutdown.
function removeBrowserProfile(path: string) {
  if (dirname(resolve(path)) !== resolve(tmpdir()) || !basename(path).startsWith("orbin-chrome-")) {
    throw new Error("Unexpected browser profile path.");
  }
  try { rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  catch { console.warn("[Next smoke] Browser profile remains locked in the temporary directory."); }
}

async function waitFor<T>(read: () => Promise<T>, valid: (value: T) => boolean, label: string): Promise<T> {
  const deadline = Date.now() + 30000;
  let last: T | undefined;
  while (Date.now() < deadline) {
    try { last = await read(); if (valid(last)) return last; } catch { /* service is starting */ }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label}. Last result: ${String(last).slice(0, 300)}`);
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No TCP address");
  await new Promise<void>(resolve => server.close(() => resolve()));
  return address.port;
}

class DevTools {
  private id = 0;
  readonly events: string[] = [];
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private socket: WebSocket;
  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.addEventListener("message", event => {
      const message = JSON.parse(String(event.data));
      if (message.method === "Network.webSocketHandshakeResponseReceived" ||
          message.method === "Runtime.exceptionThrown") {
        this.events.push(JSON.stringify(message).slice(0, 1000));
      }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
  }
  async call(method: string, params: object = {}): Promise<any> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      await new Promise<void>((resolve, reject) => {
        this.socket.addEventListener("open", () => resolve(), { once: true });
        this.socket.addEventListener("error", () => reject(new Error("DevTools connection failed")), { once: true });
      });
    }
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression: string): Promise<any> {
    const response = await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
    return response.result.value;
  }
  close() { this.socket.close(); }
}

it("renders current Next source and navigates desktop and mobile in Chromium", {
  skip: !modules || !chromium ? "Set ORBIN_NEXT_SMOKE_MODULES and ORBIN_CHROMIUM to run" : false,
  timeout: 240000,
}, async () => {
  // Next's webpack resolves real paths. A fixture on another Windows drive
  // produces invalid ./D:/... imports for pnpm-linked dependencies.
  const root = mkdtempSync(join(modules!, "..", ".orbin-next-browser-"));
  const profile = mkdtempSync(join(tmpdir(), "orbin-chrome-"));
  const children: ChildProcess[] = [];
  let stop = () => {};
  let browser: DevTools | undefined;
  let logs = "";
  const capture = (child: ChildProcess) => {
    children.push(child);
    child.stdout?.on("data", b => { logs = (logs + String(b)).slice(-12000); });
    child.stderr?.on("data", b => { logs = (logs + String(b)).slice(-12000); });
    child.on("error", e => { logs += e.message; });
  };
  const write = (path: string, content: string) => {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  };
  const page = (title: string, link = "/about") => `export default function Page() { return <main>
    <h1>${title}</h1><nav className="desktop"><a href="${link}">About desktop</a></nav>
    <nav className="mobile"><a href="${link}">About mobile</a></nav>
    <style>{\`.mobile{display:none}@media(max-width:600px){.desktop{display:none}.mobile{display:block}}\`}</style>
  </main> }`;
  try {
    write("package.json", '{"name":"orbin-preview-smoke","private":true}');
    symlinkSync(modules!, join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    write("app/layout.tsx", "export default function Layout({children}: {children: React.ReactNode}) { return <html><body>{children}</body></html> }");
    write("app/page.tsx", page("Before"));
    write("app/about/page.tsx", "export default function About() { return <h1>About destination</h1> }");
    const mirror = prepareNextPreview(root, "");
    stop = watchNextPreview(root);
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    capture(spawn(process.execPath, [join(modules!, "next/dist/bin/next"), "dev", mirror,
      ...nextPreviewFlags(root), "--hostname", "127.0.0.1", "--port", String(port)], {
      env: { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1" }, stdio: "pipe",
    }));
    await waitFor(async () => (await fetch(base)).text(), s => s.includes("Before"), "initial Next page");
    const debugPort = await freePort();
    mkdirSync(join(root, ".orbin"));
    capture(spawn(chromium!, ["--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
      "--no-first-run", `--user-data-dir=${profile}`,
      `--remote-debugging-port=${debugPort}`, "about:blank"], { stdio: "pipe" }));
    const debug = `http://127.0.0.1:${debugPort}`;
    const target = await waitFor(async () => {
      const response = await fetch(`${debug}/json/new?about:blank`, { method: "PUT" });
      return response.json() as Promise<{ webSocketDebuggerUrl: string }>;
    }, v => !!v.webSocketDebuggerUrl, "Chromium target");
    browser = new DevTools(target.webSocketDebuggerUrl);
    const cdp = browser;
    await cdp.call("Network.enable");
    await cdp.call("Runtime.enable");
    await cdp.call("Page.enable");
    await cdp.call("Page.navigate", { url: base });
    const dom = () => cdp.evaluate("document.body?.innerText || ''") as Promise<string>;
    await waitFor(dom, s => s.includes("Before"), "initial browser render");
    await waitFor(async () => cdp.events.join("\n"), s => s.includes("webSocketHandshakeResponseReceived"), "Next hot reload connection");
    await cdp.evaluate("window.__orbinMarker = 'alive'");
    write("app/page.tsx", page("After edit"));
    syncNextPreviewFile(root, "app/page.tsx");
    await sleep(2000);
    logs += "\nSmoke diagnostics " + JSON.stringify({
      serverUpdated: (await (await fetch(base)).text()).includes("After edit"),
      browser: await cdp.evaluate("({state:document.readyState,next:!!window.next,scripts:[...document.scripts].map(s=>s.src),resources:performance.getEntriesByType('resource').map(r=>[r.name,r.transferSize])})"),
    });
    await waitFor(dom, s => s.includes("After edit"), "live browser refresh");
    assert.equal(await cdp.evaluate("window.__orbinMarker"), "alive", "HMR should preserve the browser session");
    await cdp.call("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await cdp.evaluate("getComputedStyle(document.querySelector('.desktop')).display"), "block");
    await cdp.evaluate("document.querySelector('.desktop a').click()");
    await waitFor(dom, s => s.includes("About destination"), "desktop navigation");
    await cdp.call("Page.navigate", { url: base });
    await waitFor(dom, s => s.includes("After edit"), "return home");
    await cdp.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await cdp.evaluate("getComputedStyle(document.querySelector('.mobile')).display"), "block");
    await cdp.evaluate("document.querySelector('.mobile a').click()");
    await waitFor(dom, s => s.includes("About destination"), "mobile navigation");
    write("app/contact/page.tsx", "export default function Contact() { return <h1>Contact destination</h1> }");
    syncNextPreviewFile(root, "app/contact");
    write("app/page.tsx", page("Contact link", "/contact"));
    syncNextPreviewFile(root, "app/page.tsx");
    // Wait for Next to observe the source change before navigating. A browser
    // navigation during compilation can legitimately receive the previous page.
    await waitFor(async () => (await fetch(base)).text(), s => s.includes("Contact link"), "compiled navigation link");
    await cdp.call("Page.navigate", { url: base });
    await waitFor(dom, s => s.includes("Contact link"), "new navigation link");
    await cdp.evaluate("document.querySelector('.mobile a').click()");
    await waitFor(dom, s => s.includes("Contact destination"), "new route navigation");
    rmSync(join(root, "app/contact"), { recursive: true });
    syncNextPreviewFile(root, "app/contact");
    await waitFor(async () => (await fetch(`${base}/contact`)).status, s => s === 404, "deleted route");
  } catch (error) {
    throw new Error(`${String(error)}\n${logs}\nBrowser events: ${browser?.events.join("\n")}`);
  } finally {
    browser?.close();
    stop();
    await Promise.all(children.map(closeChild));
    removeBrowserProfile(profile);
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});

it("rebuilds the native Next preview and reloads the browser once per source change", {
  skip: !modules || !chromium ? "Set ORBIN_NEXT_SMOKE_MODULES and ORBIN_CHROMIUM to run" : false,
  timeout: 300000,
}, async () => {
  const root = mkdtempSync(join(modules!, "..", ".orbin-next-build-"));
  const profile = mkdtempSync(join(tmpdir(), "orbin-chrome-"));
  const children: ChildProcess[] = [];
  let stopWatch = () => {};
  let browser: DevTools | undefined;
  let proxy: ReturnType<typeof createHttpServer> | undefined;
  let server: ChildProcess | undefined;
  let logs = "";
  let rebuildError: unknown;
  const write = (path: string, content: string) => {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  };
  try {
    write("package.json", '{"name":"orbin-next-build-smoke","private":true,"scripts":{"build":"next build"}}');
    // A normal Next TypeScript project rejects static imports ending in .ts.
    // Exercise the same generated wrapper and type-check settings as production.
    write("next.config.ts", 'import type { NextConfig } from "next";\nconst config: NextConfig = { experimental: { cpus: 1 } };\nexport default config;');
    write("tsconfig.json", JSON.stringify({ compilerOptions: {
      target: "ES2022", lib: ["dom", "dom.iterable", "esnext"], allowJs: true,
      skipLibCheck: true, strict: true, noEmit: true, esModuleInterop: true,
      module: "esnext", moduleResolution: "bundler", resolveJsonModule: true,
      isolatedModules: true, jsx: "preserve", incremental: true, plugins: [{ name: "next" }],
    }, include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"], exclude: ["node_modules"] }));
    symlinkSync(modules!, join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    write("app/layout.tsx", "export default function Layout({children}: {children: React.ReactNode}) { return <html><body>{children}</body></html> }");
    write("app/page.tsx", 'export default function Page() { return <main><h1>Original build</h1><a href="/preview/smoke/about">About</a></main> }');
    write("app/about/page.tsx", "export default function About() { return <h1>About destination</h1> }");
    const mirror = prepareNextPreview(root, "/preview/smoke");
    const port = await freePort();
    const basePath = "/preview/smoke";
    const spec = createBuiltPreviewSpec({ projectId: "smoke", projectPath: root, basePath,
      host: "127.0.0.1", port, env: {} }, "next", mirror, false, 180000);
    const build = async () => {
      prepareNextPreview(root, basePath);
      server = spawn(spec.command, spec.args, { cwd: spec.cwd,
        env: { ...process.env, ...spec.env, CI: "1" }, stdio: "pipe" });
      const child = server;
      children.push(child);
      let childOutput = "";
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Build timed out")), 190000);
        child.stdout?.on("data", data => {
          logs = (logs + String(data)).slice(-10000);
          childOutput += String(data);
          if (childOutput.includes("Orbin build preview ready")) { clearTimeout(timeout); resolve(); }
        });
        child.stderr?.on("data", data => { logs = (logs + String(data)).slice(-10000); });
        child.once("exit", code => { clearTimeout(timeout); reject(new Error(`Build exited ${code}`)); });
        child.once("error", error => { clearTimeout(timeout); reject(error); });
      });
    };
    const fingerprint = builtPreviewSourceFingerprint(root);
    await build();
    setBuiltPreviewStatus("smoke", "ready");
    const onChange = () => {
      setBuiltPreviewStatus("smoke", "building");
      void (async () => {
        await closeChild(server);
        await build();
        setBuiltPreviewStatus("smoke", "ready");
        stopWatch = watchBuiltPreview(root, onChange);
      })().catch(error => { rebuildError = error; setBuiltPreviewStatus("smoke", "failed"); });
    };
    stopWatch = watchBuiltPreview(root, onChange, fingerprint);
    proxy = createHttpServer((req, res) => {
      if (req.url === basePath + "/__orbin_build_status") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(getBuiltPreviewStatus("smoke")));
        return;
      }
      const upstream = request({ host: "127.0.0.1", port, path: req.url, method: req.method,
        headers: { ...req.headers, "accept-encoding": "identity" } }, response => {
        const html = String(response.headers["content-type"]).includes("text/html");
        if (!html) { res.writeHead(response.statusCode ?? 200, response.headers); response.pipe(res); return; }
        const chunks: Buffer[] = [];
        response.on("data", chunk => chunks.push(Buffer.from(chunk)));
        response.on("end", () => {
          const version = getBuiltPreviewStatus("smoke")!.version;
          const body = Buffer.concat(chunks).toString().replace("</head>", builtPreviewReloadScript("smoke", version) + "</head>");
          res.writeHead(response.statusCode ?? 200, { "content-type": "text/html" });
          res.end(body);
        });
      });
      upstream.on("error", () => { if (!res.headersSent) res.writeHead(503); res.end(); });
      req.pipe(upstream);
    });
    await new Promise<void>(resolve => proxy!.listen(0, "127.0.0.1", resolve));
    const address = proxy.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}${basePath}/`;
    const debugPort = await freePort();
    mkdirSync(join(root, ".orbin"));
    const chrome = spawn(chromium!, ["--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
      "--no-first-run", `--user-data-dir=${profile}`,
      `--remote-debugging-port=${debugPort}`, "about:blank"], { stdio: "ignore" });
    children.push(chrome);
    const target = await waitFor(async () => (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" })).json(),
      v => !!v.webSocketDebuggerUrl, "Chromium target");
    browser = new DevTools(target.webSocketDebuggerUrl);
    await browser.call("Page.enable");
    await browser.call("Runtime.enable");
    await browser.call("Page.navigate", { url });
    const dom = () => browser!.evaluate("document.body?.innerText || ''") as Promise<string>;
    await waitFor(dom, s => s.includes("Original build"), "initial built page");
    write("app/page.tsx", 'export default function Page() { return <main><h1>Updated build</h1><a href="/preview/smoke/about">About</a></main> }');
    const deadline = Date.now() + 190000;
    while (Date.now() < deadline && !rebuildError && !(await dom()).includes("Updated build")) await sleep(1000);
    if (rebuildError) throw rebuildError;
    assert.match(await dom(), /Updated build/);
    await browser.evaluate("document.querySelector('a').click()");
    await waitFor(dom, s => s.includes("About destination"), "built navigation");
    const version = getBuiltPreviewStatus("smoke")!.version;
    await sleep(5000);
    assert.equal(getBuiltPreviewStatus("smoke")!.version, version, "unchanged source must not rebuild");
  } catch (error) { throw new Error(`${String(error)}\n${logs}`); }
  finally {
    stopWatch();
    browser?.close();
    proxy?.close();
    await Promise.all(children.map(closeChild));
    removeBrowserProfile(profile);
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
