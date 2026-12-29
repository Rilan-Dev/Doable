import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const api = fileURLToPath(new URL("../", import.meta.url));
const root = resolve(api, "../..");
const files = [
  resolve(root, "packages/shared/src/agent-timeline-projection.test.mjs"),
  resolve(root, "apps/web/src/modules/editor/chat/agent-timeline-view.test.mjs"),
  resolve(root, "apps/web/src/modules/editor/__tests__/import-preview-recovery.test.ts"),
  ...[
    "routes/chat/__tests__/timeline-live.test.mjs",
    "routes/chat/__tests__/visible-stream.test.ts",
    "routes/chat/__tests__/tool-correlation.test.ts",
    "routes/chat/__tests__/tool-display.test.ts",
    "routes/chat/__tests__/user-input-registry.test.ts",
    "routes/chat/__tests__/agent-reliability.test.ts",
    "routes/chat/__tests__/execution-journal.test.ts",
    "routes/chat/__tests__/session-retry.test.ts",
    "routes/chat/stream-recovery.supabase-gate.test.ts",
    "routes/chat/stream-recovery.intent.test.ts",
    "routes/chat/__tests__/agent-tool-journal.integration.test.ts",
    "routes/chat/__tests__/agent-approvals.integration.test.ts",
    "routes/chat/__tests__/agent-approvals-restart.integration.test.ts",
    "routes/chat/__tests__/agent-stream-lease.test.ts",
    "ai/runtime/__tests__/native-orbin-runtime.test.ts",
    "ai/runtime/__tests__/remote-runtime.test.ts",
    "ai/__tests__/trace-redaction.test.ts",
    "ai/__tests__/reasoning-effort.test.ts",
    "ai/runtime/__tests__/agent-timeline.browser.test.mjs",
    "ai/runtime/__tests__/editor-sidebar.browser.test.mjs",
    "mcp/__tests__/ssrf-guard.test.ts",
    "mcp/__tests__/transport-safety.test.ts",
    "mcp/__tests__/cache-warmer-shape.test.ts",
    "mcp/builtin/data/__tests__/transport.test.ts",
    "ai/__tests__/system-skills.test.ts",
    "github/__tests__/import-staging.test.ts",
    "github/__tests__/import-errors.test.ts",
    "frameworks/__tests__/framework-starters.test.ts",
    "projects/__tests__/detect-framework.test.ts",
    "projects/__tests__/detect-tanstack-start.test.ts",
    "projects/__tests__/preview-verification-readiness.test.ts",
    "deploy/__tests__/tanstack-node-server-entry.test.ts",
    "deploy/__tests__/tanstack-nitro-output.test.ts",
    "routes/preview-proxy/__tests__/preview-path-stream.test.ts",
    "routes/preview-proxy/__tests__/injection-stream.test.ts",
  ].map(path => resolve(api, "src", path)),
];
const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...files], {
  cwd: api, stdio: "inherit",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
