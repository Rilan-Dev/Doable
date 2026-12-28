import test from "node:test";
import assert from "node:assert/strict";
import { mapEventToSSE } from "../../../ai/sse-mapper.js";
import { publicTimelinePart } from "../timeline-parts.js";
import { publicToolInput, publicToolOutput } from "../../../ai/tool-display.js";

test("tool details retain useful fields and remove credentials from the public stream and history", () => {
  const call = mapEventToSSE({ type: "tool.execution_start", data: { toolName: "shell", toolCallId: "a",
    arguments: { command: "curl -H 'Authorization: Bearer abc123'", apiKey: "secret-value", path: "src/app.ts" } } });
  const result = mapEventToSSE({ type: "tool.execution_complete", data: { toolName: "shell", toolCallId: "a",
    success: false, result: { textResultForLlm: "password=secret-value\nBuild failed" } } });
  const callPart = publicTimelinePart(call!.type, call!.data, 1, 1);
  const resultPart = publicTimelinePart(result!.type, result!.data, 2, 2);
  const wire = JSON.stringify([call, result, callPart, resultPart]);
  assert.ok(!wire.includes("secret-value"));
  assert.ok(!wire.includes("abc123"));
  assert.match(wire, /src\/app.ts/);
  assert.match(wire, /Build failed/);
  assert.equal((resultPart?.data as { success?: boolean }).success, false);
});

test("tool diagnostics include stderr and redact error payloads", () => {
  assert.equal(publicToolOutput({ stdout: "building", stderr: "failed" }), "building\nfailed");
  assert.equal(publicToolOutput({ error: "token=secret-value" }), "token=[redacted]");
});

test("approval details redact credentials and SQL password literals", () => {
  const details = publicToolInput({ sql: "ALTER ROLE app PASSWORD 'private-value';", apiKey: "secret-key" });
  assert.deepEqual(details, { sql: "ALTER ROLE app PASSWORD [redacted];" });
});
