import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { missingNativePackage, nativeRepairPlan } from "../native-dependency-recovery.js";
import { detectPackageManager } from "../detect-runtime.js";

test("recognizes only platform-specific build tool binaries", () => {
  const output = "Error: Cannot find module '@tailwindcss/oxide-linux-x64-gnu'";
  assert.deepEqual(missingNativePackage(output, "linux", "x64", false), {
    name: "@tailwindcss/oxide-linux-x64-gnu", parent: "@tailwindcss/oxide",
  });
  assert.equal(missingNativePackage(output, "linux", "arm64", false), null);
  assert.equal(missingNativePackage(output, "linux", "x64", true), null);
  assert.equal(missingNativePackage("Cannot find module 'some-user-package'", "linux", "x64", false), null);
  assert.equal(missingNativePackage("Cannot find module './index.node'", "linux", "x64", false), null);
  assert.equal(missingNativePackage("Cannot find module '@esbuild/linux-x64'", "linux", "x64", false)?.parent, "esbuild");
});

test("requires an exact version declared by the installed parent", async () => {
  const root = await mkdtemp(join(tmpdir(), "doable-native-test-"));
  try {
    const suffix = process.platform === "linux"
      ? "-" + ((process.report?.getReport() as { header?: { glibcVersionRuntime?: string } })?.header?.glibcVersionRuntime ? "gnu" : "musl")
      : "";
    const name = "@tailwindcss/oxide-" + process.platform + "-" + process.arch + suffix;
    if (!["x64", "arm64"].includes(process.arch)) return;
    const parent = join(root, "node_modules", "@tailwindcss", "oxide");
    await mkdir(parent, { recursive: true });
    const manifest = join(parent, "package.json");
    const output = "Cannot find module '" + name + "'";
    await writeFile(manifest, JSON.stringify({ optionalDependencies: { [name]: "^4.3.5" } }));
    assert.equal(await nativeRepairPlan(root, output), null);
    await writeFile(manifest, JSON.stringify({ optionalDependencies: { [name]: "4.3.5" } }));
    assert.equal((await nativeRepairPlan(root, output))?.version, "4.3.5");
    const binary = join(root, "node_modules", name);
    await mkdir(binary, { recursive: true });
    await writeFile(join(binary, "package.json"), JSON.stringify({ name, main: "index.js" }));
    await writeFile(join(binary, "index.js"), "");
    assert.equal(await nativeRepairPlan(root, output), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("prefers npm lockfile over an incidental bun lockfile", async () => {
  const root = await mkdtemp(join(tmpdir(), "doable-manager-test-"));
  try {
    await Promise.all(["bun.lock", "package-lock.json"].map(name => writeFile(join(root, name), "{}")));
    assert.equal(detectPackageManager(root), "npm");
    await writeFile(join(root, "package.json"), JSON.stringify({ packageManager: "bun@1.2.0" }));
    assert.equal(detectPackageManager(root), "bun");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
