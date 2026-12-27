import assert from "node:assert/strict";
import { spawn } from "node:child_process";

// CI creates this database explicitly. Never run these tests against the application database.
assert.equal(process.env.ORBIN_LIBRARY_CI, "1");
assert.ok(process.env.DATABASE_URL);
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "postgres");
url.pathname = "/orbin_agent_test_library";
const child = spawn(process.execPath, ["--import", "tsx", "--test",
  "services/api/src/library/__tests__/component-bundle.test.ts",
  "services/api/src/routes/__tests__/component-library.integration.test.ts",
], { stdio: "inherit", env: { ...process.env, ORBIN_AGENT_TEST_DATABASE_URL: url.toString() } });
child.on("exit", code => { process.exitCode = code ?? 1; });
