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

export function beginPreviewRecovery(storage: Storage, projectId: string): void {
  try { storage.setItem(importRecoveryKey(projectId), JSON.stringify({ attempts: 0, signatures: [] })); } catch {}
}

/** Turn an iframe error into a bounded diagnostic for the first preview only. */
export function previewRuntimeDiagnostic(value: unknown) {
  if (!Array.isArray(value)) return null;
  const messages = value.flatMap((entry: unknown) => {
    if (!entry || typeof entry !== "object" || typeof (entry as { message?: unknown }).message !== "string") return [];
    const message = (entry as { message: string }).message.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 1200);
    if (!message || /failed to fetch|networkerror|websocket|net::|unauthorized|forbidden|cors policy|chrome-extension:/i.test(message)) return [];
    return [message];
  }).slice(0, 3);
  if (!messages.length) return null;
  const message = [...new Set(messages)].join("\n");
  return {
    code: /vite error|syntaxerror|failed to resolve import|module not found/i.test(message) ? "PREVIEW_COMPILE_FAILED" : "PREVIEW_RUNTIME_FAILED",
    stage: /vite error|syntaxerror|failed to resolve import|module not found/i.test(message) ? "compilation" : "runtime",
    message, explanation: "The preview reported an application error.", framework: null, file: null, line: null,
    logs: message, resolution: "Inspect the application source and correct the reported error.",
    timestamp: new Date().toISOString(), correlationId: "preview-runtime",
  };
}

/** Only repair failures that can be corrected in the imported source or its
 * declared dependencies. Configuration and credential problems need user input. */
export function nextImportPreviewRepair(state: ImportPreviewRecovery, diagnostic: Diagnostic): ImportPreviewRecovery | null {
  if (!Number.isSafeInteger(state.attempts) || state.attempts < 0 ||
    !Array.isArray(state.signatures) || state.attempts >= 6 || diagnostic.stage === "configuration" ||
    (diagnostic.stage !== "compilation" && diagnostic.stage !== "runtime" && !diagnostic.dependency)) return null;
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
