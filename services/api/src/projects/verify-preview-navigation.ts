import { getBrowser, touchIdleTimer } from "../thumbnails/capture.js";
import { getDevServerInternalUrl } from "./dev-server-ops.js";
import { getBuiltPreviewStatus } from "./built-preview.js";

let verificationActive = false;

/** Verify a project-owned route using isolated desktop and mobile browser contexts. */
export async function verifyPreviewNavigation(projectId: string, route: string) {
  if (!/^\/(?!\/)[a-zA-Z0-9/_-]*$/.test(route) || route.includes("..")) {
    return { success: false, error: "Provide a project-relative route such as /about." };
  }
  const origin = getDevServerInternalUrl(projectId);
  if (!origin) return { success: false, error: "Start the project preview first." };
  const status = getBuiltPreviewStatus(projectId);
  if (status && status.phase !== "ready") return { success: false, error: "Wait for the preview build to finish." };
  if (verificationActive) return { success: false, error: "A browser verification is already running. Retry shortly." };
  verificationActive = true;
  try {
    const browser = await getBrowser();
    const context = await browser.createBrowserContext();
    try {
      const page = await context.newPage();
      const base = `/preview/${projectId}`;
      const target = (base + (route === "/" ? "" : route)).replace(/\/$/, "");
      await page.setRequestInterception(true);
      page.on("request", req => {
        let allowed = false;
        try {
          const url = new URL(req.url());
          allowed = (url.origin === origin && ["GET", "HEAD"].includes(req.method())) ||
            ["data:", "blob:", "about:"].includes(url.protocol);
        } catch { /* deny malformed URLs */ }
        void (allowed ? req.continue() : req.abort()).catch(() => {});
      });
      const results: Array<{ viewport: string; passed: boolean; detail: string }> = [];
      for (const [viewport, width, height] of [["desktop", 1280, 800], ["mobile", 390, 844]] as const) {
        try {
          await page.setViewport({ width, height });
          const home = await page.goto(origin + base + "/", { waitUntil: "networkidle2", timeout: 20000 });
          if (!home?.ok()) throw new Error("Preview home failed to load.");
          const renderedText = () => page.evaluate("document.querySelector('main')?.innerText || document.body?.innerText || ''") as Promise<string>;
          const homeText = await renderedText();
          const findLink = `(() => {
            const target = ${JSON.stringify(target)};
            const visible = e => { const r=e.getBoundingClientRect(), s=getComputedStyle(e); return r.width>0 && r.height>0 && s.visibility!=="hidden" && s.display!=="none"; };
            const link = [...document.querySelectorAll("nav a, header a, [role=navigation] a")].find(a => {
              try { const u=new URL(a.href); return u.origin===location.origin && !a.hasAttribute("download") &&
                (!a.target || a.target==="_self") && u.pathname.replace(/\\/$/,"")===target && visible(a); } catch { return false; }
            });
            if (!link) return false;
            link.setAttribute("data-orbin-verify-link","true"); return true;
          })()`;
          let found = await page.evaluate(findLink) as boolean;
          if (!found && viewport === "mobile") {
            const menu = await page.evaluate(`(() => {
              const b=[...document.querySelectorAll("button")].find(e => {
                const label=(e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").trim();
                return /^(open |show |toggle |main |primary )*(menu|navigation)( toggle)?$/i.test(label) &&
                  !e.disabled && e.getBoundingClientRect().width>0 && getComputedStyle(e).visibility!=="hidden";
              });
              if (!b) return false; b.setAttribute("data-orbin-verify-menu","true"); return true;
            })()`) as boolean;
            if (menu) {
              await page.click('[data-orbin-verify-menu="true"]');
              await new Promise(resolve => setTimeout(resolve, 300));
              found = await page.evaluate(findLink) as boolean;
            }
          }
          if (!found) throw new Error("No visible navigation link to the requested route.");
          await page.click('[data-orbin-verify-link="true"]');
          await page.waitForFunction(`location.pathname.replace(/\\/$/,"") === ${JSON.stringify(target)} && !!document.body?.innerText.trim()`, { timeout: 15000 });
          if (route !== "/" && (await renderedText()).trim() === homeText.trim()) {
            throw new Error("The destination rendered the same content as the home page. Inspect the route.");
          }
          const direct = await page.goto(origin + target, { waitUntil: "domcontentloaded", timeout: 15000 });
          if (!direct?.ok()) throw new Error("The destination did not return a successful response.");
          results.push({ viewport, passed: true, detail: "Navigation click and destination response verified." });
        } catch (error) {
          results.push({ viewport, passed: false, detail: error instanceof Error ? error.message : String(error) });
        }
      }
      return { success: results.every(r => r.passed), route, results };
    } finally { await context.close(); }
  } catch (error) {
    return { success: false, error: `Browser verification failed: ${error instanceof Error ? error.message : String(error)}` };
  } finally { verificationActive = false; touchIdleTimer(); }
}
