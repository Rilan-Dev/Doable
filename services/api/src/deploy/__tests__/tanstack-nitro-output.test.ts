import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { stageTanstackNitroOutput } from "../tanstack-nitro-output.js";

test("staged TanStack Nitro server serves its relative public assets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "doable-nitro-"));
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await mkdir(path.join(root, ".output", "server"), { recursive: true });
    await mkdir(path.join(root, ".output", "public"), { recursive: true });
    await writeFile(path.join(root, ".output", "public", "asset.txt"), "asset");
    await writeFile(path.join(root, ".output", "server", "index.mjs"), `
      import { createServer } from "node:http";
      import { readFile } from "node:fs/promises";
      createServer(async (_req, res) => {
        res.end(await readFile(new URL("../public/asset.txt", import.meta.url)));
      }).listen(0, "127.0.0.1", function() { console.log(this.address().port); });
    `);
    const staged = await stageTanstackNitroOutput(root);
    assert.match(await readFile(path.join(staged, "index.mjs"), "utf8"), /\.output\/server\/index\.mjs/);
    child = spawn(process.execPath, [path.join(staged, "index.mjs")], { stdio: ["ignore", "pipe", "pipe"] });
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("server startup timed out")), 10000);
      child!.stdout!.once("data", data => { clearTimeout(timer); resolve(Number(String(data).trim())); });
      child!.once("error", err => { clearTimeout(timer); reject(err); });
      child!.once("exit", code => { clearTimeout(timer); reject(new Error(`server exited: ${code}`)); });
    });
    const response = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "asset");
  } finally {
    child?.kill();
    await rm(root, { recursive: true, force: true });
  }
});
