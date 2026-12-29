import { createHash } from "node:crypto";
import type { ByokProviderConfig } from "../../ai/engine-types.js";

/** Bind an SDK session to its actual provider without storing credentials. */
export function computeProviderFingerprint(
  provider: ByokProviderConfig | undefined,
  model: string | undefined,
  githubToken?: string,
): string {
  const binding = [
    model ?? null,
    provider ? [
      provider.type ?? null, provider.wireApi ?? null, provider.baseUrl,
      provider.apiKey ?? null, provider.bearerToken ?? null,
      provider.azure?.apiVersion ?? null,
    ] : null,
    githubToken ?? null,
  ];
  return createHash("sha256").update(JSON.stringify(binding)).digest("hex");
}

/** Legacy sessions have no binding and must start a fresh SDK session. */
export function canResumeProviderSession(
  stored: string | null | undefined,
  current: string,
): boolean {
  return !!stored && stored === current;
}
