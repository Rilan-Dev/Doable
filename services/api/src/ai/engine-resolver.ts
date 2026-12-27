/**
 * Resolve the platform's single chat model and provider. The platform plan
 * default owns the credential. Request and personal model overrides are ignored.
 */
import { sql } from "../db/index.js";
import { aiSettingsQueries, platformAiDefaultsQueries } from "@orbin/db";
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

  // Tier 5.5: Self-heal — still no usable provider/account after tiers 1–5.
  // This is the genuinely-broken state where app generation silently produces
  // no files ("the AI didn't edit any files"): the workspace's builder default
  // is "GitHub Copilot / Server Default" with no connected account (the
  // out-of-the-box default for EVERY workspace, and the state an AI-Settings
  // save can leave behind) AND no provider has been provisioned into it.
  //
  // Provision / point at the platform-configured provider on demand so app
  // generation works out of the box on EVERY install method (docker /
  // baremetal / orbin-cli): applyPlatformAiDefault sources the key from
  // platform_config, which is env-seeded by seedAiProviderFromEnv and/or the
  // setup wizard. Nothing here is host-specific. Idempotent and self-limiting:
  // once the workspace has a usable default, the normal tiers resolve and this
  // block is skipped. No-ops safely when the operator configured no key.
  if (!selectedCopilotAccountId && !selectedProviderId && !resolvedProvider && workspaceId) {
    try {
      const [ws] = await sql<{ plan: string; owner_id: string }[]>`
        SELECT plan, owner_id FROM workspaces WHERE id = ${workspaceId}
      `;
      if (ws?.owner_id) {
        const healed = await applyPlatformAiDefault(workspaceId, ws.owner_id, ws.plan ?? "free");
        if (healed) {
          const cfg = await aiSettingsDb.getEffectiveAiConfig(workspaceId, userId);
          if (cfg?.default_source === "custom" && cfg.default_provider_id) {
            selectedProviderId = cfg.default_provider_id;
            providerSource = "platform_seeded";
            if (!resolvedModel && cfg.default_provider_model) {
              resolvedModel = cfg.default_provider_model;
              modelSource = "platform_seeded";
            }
          }
        }
      }
    } catch (err) {
      console.error("[Chat] AI self-heal provisioning failed:", err);
    }
  }

  if (selectedProviderId && !resolvedProvider) {
    try {
      const providerData = await aiSettingsDb.getProviderWithKey(selectedProviderId);
      if (providerData) {
        resolvedProvider = {
          type: providerData.row.provider_type as "openai" | "azure" | "anthropic",
          baseUrl: providerData.row.base_url,
          apiKey: providerData.apiKey ?? undefined,
          bearerToken: providerData.bearerToken ?? undefined,
          ...(providerData.row.wire_api ? { wireApi: providerData.row.wire_api as "completions" | "responses" } : {}),
          ...(providerData.row.azure_api_version
            ? { azure: { apiVersion: providerData.row.azure_api_version } }
            : {}),
        };
      }
    } catch (err) {
      console.error("[Chat] Failed to decrypt provider key:", err);
    }
  }

  // BUG-GEMINI-400: Gemini's OpenAI-compat endpoint rejects parameters the
  // Copilot SDK sends (parallel_tool_calls, frequency_penalty, etc.) with a
  // 400 and empty body on multi-turn tool calls. Route through the local
  // proxy that strips those unsupported fields before forwarding to Google.
  if (resolvedProvider && isGeminiProvider(resolvedProvider.baseUrl)) {
    resolvedProvider = rewriteGeminiBaseUrl(resolvedProvider);
  } else if (resolvedProvider) {
    // Every other BYOK provider goes through the compat proxy, which only
    // normalizes the RESPONSE stream (it drops information-free keepalive
    // chunks that break the Copilot CLI's per-completion finish_reason
    // check). The request is forwarded byte-for-byte, so a well-behaved
    // provider sees no difference. Gemini keeps its own proxy above because
    // that one also has to rewrite the request body.
    resolvedProvider = rewriteCompatBaseUrl(resolvedProvider);
  }

  if (selectedCopilotAccountId) {
    try {
      githubToken = (await aiSettingsDb.getCopilotAccountToken(selectedCopilotAccountId)) ?? undefined;
    } catch (err) {
      console.error("[Chat] Failed to decrypt copilot account token:", err);
    }
  }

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
