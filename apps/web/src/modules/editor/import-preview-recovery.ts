export interface ImportPreviewRecovery {
  attempts: number;
  signatures: string[];
}

interface Diagnostic {
  code?: string;
  stage: string;
  message: string;
  file?: string | null;
  dependency?: string | null;
}

export const importRecoveryKey = (projectId: string) => "orbin_import_preview_" + projectId;

/** Only repair failures that can be corrected in the imported source or its
 * declared dependencies. Configuration and credential problems need user input. */
export function nextImportPreviewRepair(state: ImportPreviewRecovery, diagnostic: Diagnostic): ImportPreviewRecovery | null {
  if (!Number.isSafeInteger(state.attempts) || state.attempts < 0 ||
    !Array.isArray(state.signatures) || diagnostic.stage === "configuration" ||
    (diagnostic.stage !== "compilation" && !diagnostic.dependency)) return null;
  const input = [diagnostic.code, diagnostic.file, diagnostic.dependency, diagnostic.message].join("|").slice(0, 4000);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  const signature = (hash >>> 0).toString(16);
  if (state.signatures.includes(signature)) return null;
  return { attempts: state.attempts + 1, signatures: [...state.signatures, signature] };
}

export function readImportPreviewRecovery(storage: Storage, projectId: string): ImportPreviewRecovery | null {
  try {
    const raw = storage.getItem(importRecoveryKey(projectId));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const state = value as ImportPreviewRecovery;
    return Number.isSafeInteger(state.attempts) && state.attempts >= 0 && Array.isArray(state.signatures) &&
      state.attempts === state.signatures.length &&
      state.signatures.every(s => typeof s === "string") ? state : null;
  } catch { return null; }
}
