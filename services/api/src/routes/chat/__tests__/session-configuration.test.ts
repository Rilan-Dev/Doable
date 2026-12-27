import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configurationFingerprint } from "../session-configuration.js";
import { chatSessionKey, evictProjectSessions, projectSessions, projectSessionConfigurations } from "../session-state.js";

describe("chat session configuration", () => {
  it("changes for prompt, tool schema and skill content changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbin-skills-"));
    try {
      const file = join(dir, "SKILL.md");
      writeFileSync(file, "first");
      const tools = [{ name: "read", parameters: { type: "object" } }, { name: "edit" }];
      const fingerprint = () => configurationFingerprint("prompt", tools, [dir]);
      const original = fingerprint();
      assert.equal(configurationFingerprint("prompt", [...tools].reverse(), [dir]), original);
      assert.notEqual(configurationFingerprint("new prompt", tools, [dir]), original);
      assert.notEqual(configurationFingerprint("prompt", [{ name: "read", parameters: { type: "string" } }], [dir]), original);
      writeFileSync(file, "second");
      assert.notEqual(fingerprint(), original);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("isolates cached sessions by user and evicts only the requested project", () => {
    const a = chatSessionKey("project-a", "user-a");
    const b = chatSessionKey("project-a", "user-b");
    const c = chatSessionKey("project-b", "user-a", "visual-edit");
    assert.notEqual(a, b);
    for (const key of [a, b, c]) { projectSessions.set(key, key); projectSessionConfigurations.set(key, "hash"); }
    assert.equal(evictProjectSessions("project-a"), 2);
    assert.equal(projectSessions.has(a), false);
    assert.equal(projectSessionConfigurations.has(b), false);
    assert.equal(projectSessions.has(c), true);
    evictProjectSessions("project-b");
  });
});
