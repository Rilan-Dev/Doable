/**
 * Resolve the platform's single chat model and provider. The platform plan
 * default owns the credential. Request and personal model overrides are ignored.
 */
import { sql } from "../db/index.js";
import { aiSettingsQueries, platformAiDefaultsQueries } from "@doable/db";
import type { ByokProviderConfig } from "./providers/copilot.js";
import { ENCRYPTION_KEY } from "../lib/secrets.js";
import { applyPlatformAiDefault } from "../routes/auth/platform-ai-bootstrap.js";
import { encodeUpstream } from "../routes/compat-proxy.js";

export const PLATFORM_CHAT_MODEL = "gpt-6-luna";
const aiSettings = aiSettingsQueries(sql, ENCRYPTION_KEY);
const platformDefaults = platformAiDefaultsQueries(sql);

export async function resolveAiEngine(
  projectId: string,
  _userId: string,
  _overrides: {
    copilotAccountId?: string;
    providerId?: string;
    provider?: ByokProviderConfig;
    model?: string;
  },
): Promise<{
  model: string;
  provider: ByokProviderConfig;
  githubToken?: undefined;
  providerId: string;
  modelSource: string;
  providerSource: string;
}> {
  const [workspace] = await sql<{ id: string; plan: string; owner_id: string }[]>
    `SELECT w.id, w.plan, w.owner_id FROM projects p
      JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ${projectId}`;
  if (!workspace) throw new Error("Project workspace not found");

  const defaults = await platformDefaults.getForPlan(workspace.plan);
  let providerId = defaults?.source === "custom" ? defaults.provider_id : null;
  if (!providerId) {
    // Environment-seeded installations provision a workspace provider on demand.
    await applyPlatformAiDefault(workspace.id, workspace.owner_id, workspace.plan);
    const settings = await aiSettings.getSettings(workspace.id);
    providerId = settings?.default_source === "custom" ? settings.default_provider_id : null;
  }
  if (!providerId) throw new Error("The platform OpenAI chat provider is not configured");

  const data = await aiSettings.getProviderWithKey(providerId);
  if (!data || data.row.provider_type !== "openai" || (!data.apiKey && !data.bearerToken)) {
    throw new Error("The platform OpenAI chat provider is unavailable");
  }
  const baseUrl = data.row.base_url.replace(/\/$/, "");
  const token = encodeUpstream(baseUrl);
  return {
    model: PLATFORM_CHAT_MODEL,
    provider: {
      type: "openai",
      wireApi: "responses",
      baseUrl: `http://127.0.0.1:${process.env.PORT ?? "4000"}/__compat-proxy/${token}`,
      apiKey: data.apiKey ?? undefined,
      bearerToken: data.bearerToken ?? undefined,
    },
    providerId,
    modelSource: "platform",
    providerSource: "platform",
  };
}
