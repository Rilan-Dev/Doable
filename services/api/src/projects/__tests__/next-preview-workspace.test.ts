import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, linkSync, statSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareNextPreview, syncNextPreviewFile, watchNextPreview } from "../next-preview-workspace.js";

describe("Next preview workspace", () => {
  it("loads TypeScript configs without a forbidden TypeScript import in the mirror", () => {
    const root = mkdtempSync(join(tmpdir(), "orbin-next-config-"));
    try {
      const original = 'import type { NextConfig } from "next";\nconst config: NextConfig = {};\nexport default config;\n';
      writeFileSync(join(root, "next.config.ts"), original);
      const mirror = prepareNextPreview(root, "/preview/test");
      const wrapper = readFileSync(join(mirror, "next.config.ts"), "utf8");
      assert.match(wrapper, /require\("\.\.\/next\.config\.ts"\)/);
      assert.doesNotMatch(wrapper, /from\s+["']\.\.\/next\.config\.ts["']/);
      assert.equal(readFileSync(join(root, "next.config.ts"), "utf8"), original);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("detaches legacy hardlinks and follows atomic saves, creation, rename and deletion", () => {
    const root = mkdtempSync(join(tmpdir(), "orbin-next-test-"));
    try {
      mkdirSync(join(root, "app"));
      writeFileSync(join(root, "app", "page.tsx"), "first");
      const mirror = join(root, ".orbin-next-preview");
      mkdirSync(join(mirror, "app"), { recursive: true });
      linkSync(join(root, "app", "page.tsx"), join(mirror, "app", "page.tsx"));
      prepareNextPreview(root, "/preview");
      assert.notEqual(statSync(join(root, "app", "page.tsx")).ino, statSync(join(mirror, "app", "page.tsx")).ino);
      writeFileSync(join(root, "app", "replacement"), "other");
      renameSync(join(root, "app", "replacement"), join(root, "app", "page.tsx"));
      syncNextPreviewFile(root, "app/page.tsx");
      assert.equal(readFileSync(join(mirror, "app", "page.tsx"), "utf8"), "other");
      mkdirSync(join(root, "app", "about"));
      writeFileSync(join(root, "app", "about", "page.tsx"), "about");
      syncNextPreviewFile(root, "app/about");
      assert.equal(readFileSync(join(mirror, "app", "about", "page.tsx"), "utf8"), "about");
      renameSync(join(root, "app", "about"), join(root, "app", "contact"));
      syncNextPreviewFile(root, "app/about");
      syncNextPreviewFile(root, "app/contact");
      assert.equal(existsSync(join(mirror, "app", "about")), false);
      assert.equal(readFileSync(join(mirror, "app", "contact", "page.tsx"), "utf8"), "about");
      rmSync(join(root, "app", "contact"), { recursive: true });
      syncNextPreviewFile(root, "app/contact");
      assert.equal(existsSync(join(mirror, "app", "contact")), false);
      syncNextPreviewFile(root, "../outside");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("observes external source changes while running", async () => {
    const root = mkdtempSync(join(tmpdir(), "orbin-next-watch-"));
    let stop = () => {};
    try {
      mkdirSync(join(root, "app"));
      writeFileSync(join(root, "app", "page.tsx"), "before");
      const mirror = prepareNextPreview(root, "/preview");
      stop = watchNextPreview(root);
      writeFileSync(join(root, "app", "page.tsx"), "after change");
      const deadline = Date.now() + 8000;
      while (readFileSync(join(mirror, "app", "page.tsx"), "utf8") !== "after change" && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(readFileSync(join(mirror, "app", "page.tsx"), "utf8"), "after change");
    } finally { stop(); rmSync(root, { recursive: true, force: true }); }
  });
});
