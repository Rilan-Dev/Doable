import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

test("verifies visible desktop and mobile links and rejects missing routes", {
  skip: !process.env.ORBIN_CHROMIUM ? "Set ORBIN_CHROMIUM and PUPPETEER_EXECUTABLE_PATH to run" : false,
  timeout: 90000,
}, async () => {
  const { servers } = await import("../dev-server-core.js");
  const { verifyPreviewNavigation } = await import("../verify-preview-navigation.js");
  const { closeBrowser } = await import("../../thumbnails/capture.js");
  const id = "navigation-smoke";
  const base = `/preview/${id}`;
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    if (req.url === base + "/about") { res.end("<h1>About destination</h1>"); return; }
    if (req.url !== base + "/") { res.writeHead(404); res.end("Missing"); return; }
    res.end(`<!doctype html><html><head><style>
      .mobile {display:none} @media(max-width:600px) {.desktop{display:none}.mobile{display:block}}
      </style></head><body><h1>Home</h1>
      <nav class="desktop"><a href="${base}/about">About</a></nav>
      <button class="mobile" onclick="document.querySelector('#mobile-nav').hidden=false"><span>Open main menu</span></button>
      <nav id="mobile-nav" hidden><a href="${base}/about">About</a></nav></body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  servers.set(id, { projectId: id, port: address.port, process: { exitCode: null } } as any);
  try {
    const result = await verifyPreviewNavigation(id, "/about");
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal((await verifyPreviewNavigation(id, "/missing")).success, false);
    assert.equal((await verifyPreviewNavigation(id, "//example.com")).success, false);
  } finally {
    servers.delete(id);
    await closeBrowser();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
