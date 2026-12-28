// Run inside the isolated preview API with ORBIN_PREVIEW_SEED=1. The password
// and scoped relay token are read from mounted files and never printed.
import { readFileSync } from "node:fs";
import { sql, closeDb } from "/app/services/api/src/db/index.ts";
import { ENCRYPTION_KEY } from "/app/services/api/src/lib/secrets.ts";
import { setConfig } from "/app/services/api/src/lib/platformConfig.ts";
import { aiSettingsQueries } from "/app/packages/db/src/queries/ai-settings.ts";
import { platformAiDefaultsQueries } from "/app/packages/db/src/queries/platform-ai-defaults.ts";

const db = new URL(process.env.DATABASE_URL ?? "invalid:");
if (process.env.ORBIN_PREVIEW_SEED !== "1" || db.hostname !== "postgres" || db.pathname !== "/doable") {
  throw Error("Refusing to seed outside the isolated preview database");
}
const email = "orbin-preview-owner@example.invalid";
const password = readFileSync("/run/preview/owner-password", "utf8").trim();
const relayToken = readFileSync("/run/preview/relay-token", "utf8").trim();
if (password.length < 32 || relayToken.length < 32) throw Error("Invalid preview credentials");
try {
  const register = await fetch("http://127.0.0.1:4000/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, displayName: "Orbin Preview Owner" }),
  });
  if (![201, 409].includes(register.status)) throw Error("Preview owner registration failed: " + register.status);
  const [owner] = await sql`SELECT id FROM users WHERE email = ${email}`;
  const [workspace] = await sql`SELECT id FROM workspaces WHERE owner_id = ${owner.id} ORDER BY created_at LIMIT 1`;
  if (!workspace) throw Error("Preview workspace missing");
  const [existing] = await sql`SELECT id FROM ai_providers WHERE workspace_id = ${workspace.id} AND label = 'Preview relay' LIMIT 1`;
  const providerId = existing?.id ?? (await aiSettingsQueries(sql, ENCRYPTION_KEY).addProvider({
    workspaceId: workspace.id, label: "Preview relay", providerType: "openai",
    baseUrl: "http://relay:8080/v1", bearerToken: relayToken, addedBy: owner.id,
  })).id;
  await sql`UPDATE ai_providers SET is_valid = true, wire_api = 'responses' WHERE id = ${providerId}`;
  const defaults = platformAiDefaultsQueries(sql);
  for (const plan of ["free", "pro", "business", "enterprise"]) {
    await defaults.upsert({ plan, source: "custom", providerId, providerModel: "gpt-6-luna", updatedBy: owner.id });
  }
  await setConfig("setup_completed_at", new Date().toISOString(), { updatedBy: owner.id });
  const login = await fetch("http://127.0.0.1:4000/auth/login", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
  });
  if (!login.ok) throw Error("Preview owner login failed: " + login.status);
  console.log("Isolated preview owner, model and login verified.");
} finally { await closeDb(); }
