import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectRuntime } from "../detect-runtime.js";
import { prepareNextPreview } from "../next-preview-workspace.js";

function fixture(files: Record<string,string>, run: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(),"doable-runtime-"));
  try {
    for (const [name,content] of Object.entries(files)) {
      const target = join(root,name);
      mkdirSync(join(target,".."), { recursive: true });
      writeFileSync(target,content);
    }
    run(root);
  } finally { rmSync(root,{recursive:true,force:true}); }
}
test("Next wins over Vite and distinguishes routers", () => {
  fixture({"package.json":JSON.stringify({dependencies:{next:"16",vite:"7"}}),"app/page.tsx":""}, root => {
    assert.equal(detectRuntime(root)?.kind,"next-app");
  });
  fixture({"package.json":'{"dependencies":{"next":"15"}}',"pages/index.tsx":""}, root => {
    assert.equal(detectRuntime(root)?.kind,"next-pages");
  });
});
test("TanStack Start uses its own framework, router alone does not imply Start", () => {
  fixture({"package.json":'{"dependencies":{"@tanstack/react-start":"1","vite":"7"},"packageManager":"pnpm@10"}'}, root => {
    assert.deepEqual(detectRuntime(root),{frameworkId:"tanstack-start",kind:"tanstack-start",packageManager:"pnpm"});
  });
  fixture({"package.json":'{"dependencies":{"@tanstack/react-router":"1","vite":"7"}}'}, root => {
    assert.equal(detectRuntime(root)?.kind,"vite");
  });
});
test("plain JS and static HTML do not require React", () => {
  fixture({"package.json":'{"devDependencies":{"vite":"7"}}',"index.html":""}, root => assert.equal(detectRuntime(root)?.frameworkId,"vite-js"));
  fixture({"package.json":'{"dependencies":{"react":"19"},"devDependencies":{"vite":"7"}}',"index.html":""}, root => assert.equal(detectRuntime(root)?.frameworkId,"vite-react"));
  fixture({"index.html":""}, root => assert.equal(detectRuntime(root)?.frameworkId,"static-html"));
  fixture({"package.json":'{"dependencies":{"express":"4"}}'}, root => assert.equal(detectRuntime(root),null));
});
test("Next preview preserves original config", () => {
  fixture({"next.config.mjs":"export default { poweredByHeader: false }","app/page.tsx":""}, root => {
    const dir=prepareNextPreview(root,"/preview/test/");
    assert.equal(prepareNextPreview(root,"/preview/test/"),dir);
  });
});
