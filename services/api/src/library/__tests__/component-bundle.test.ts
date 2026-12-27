import { test } from "node:test";
import assert from "node:assert/strict";
import { bundleComponent, componentDocument } from "../component-bundle.js";

test("compiles React ahead of time and safely serializes props", async () => {
  const source = "export default function Card({name}: {name: string}) { return <div>Hello {name}</div> }";
  const bundle = await bundleComponent(source, "tsx");
  assert.ok(bundle && bundle.includes("createRoot"));
  const html = componentDocument(source, "tsx", bundle, { name: "</script><script>alert(1)</script>" });
  assert.match(html, /document\.createElement\("script"\)/);
  assert.ok(!html.includes("<script>alert(1)</script>"));
});
test("rejects server and external imports", async () => {
  for (const path of ["node:fs", "fs", "../../secret", "https://example.com/module.js", "unapproved-package"]) {
    await assert.rejects(bundleComponent(`import value from '${path}'; export default value`, "js"));
  }
});
test("preserves HTML and escapes CSS style termination", async () => {
  assert.equal(await bundleComponent("<p>Hello</p>", "html"), null);
  assert.equal(componentDocument("<p>Hello</p>", "html", null), "<p>Hello</p>");
  assert.ok(!componentDocument("</style><script>bad()</script>", "css", null).includes("<script>"));
});
