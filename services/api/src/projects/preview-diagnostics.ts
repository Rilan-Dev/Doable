import { randomUUID } from "node:crypto";
import { scrubSecrets } from "../tracing/secret-patterns.js";
export interface PreviewDiagnostic {
  code: string; message: string; explanation: string; stage: "startup" | "compilation" | "configuration";
  framework: string | null; runtime: string | null; exitCode: number | null; stack: string | null;
  file: string | null; line: number | null; dependency: string | null; timestamp: string;
  correlationId: string; retryable: boolean; resolution: string; logs: string;
}
const failures = new Map<string, PreviewDiagnostic>();
export function sanitizePreviewText(text: string, root = "", secrets: string[] = []): string {
  let value = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
  for (const secret of secrets) if (secret.length >= 4) value = value.split(secret).join("[REDACTED]");
  if (root) value = value.split(root).join("<project>");
  return scrubSecrets(value).replace(/((?:password|secret|token|api[_-]?key|authorization)\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[REDACTED]@").slice(-32768);
}
export function recordPreviewFailure(id: string, input: {
  message: string; logs?: string; framework?: string | null; exitCode?: number | null;
  root?: string; secrets?: string[]; stage?: PreviewDiagnostic["stage"];
}): PreviewDiagnostic {
  const logs = sanitizePreviewText(input.logs ?? "", input.root, input.secrets);
  const originalMessage = sanitizePreviewText(input.message, input.root, input.secrets);
  const actionable = logs.split("\n").find(line => /(?:Error:|Cannot find (?:module|package)|Could not resolve|Failed to load config|SyntaxError|UNRESOLVED_IMPORT)/i.test(line) && !/^\s+at /.test(line));
  const message = actionable?.trim().slice(0, 1000) || originalMessage;
  const combined = message + "\n" + logs;
  const missing = combined.match(/Cannot find (?:module|package) ['"]([^'"]+)['"]/i);
  const loc = combined.match(/(?:<project>\/|(?:^|\s|\.\/))([\w./-]+\.[cm]?[jt]sx?):(\d+)(?::\d+)?/m);
  const stage = input.stage ?? (/compil|syntaxerror|parse error|failed to load config|unresolved_import/i.test(combined) ? "compilation" : "startup");
  const diagnostic: PreviewDiagnostic = {
    code: stage === "compilation" ? "PREVIEW_COMPILE_FAILED" : stage === "configuration" ? "PREVIEW_CONFIGURATION_REQUIRED" : "PREVIEW_START_FAILED",
    message, explanation: stage === "compilation" ? "The application could not compile." : stage === "configuration" ? "The runtime configuration needs attention." : "The development server could not start.",
    stage, framework: input.framework ?? null, runtime: input.framework ?? null, exitCode: input.exitCode ?? null,
    stack: combined.split("\n").filter(l => /^\s+at /.test(l)).slice(0,12).join("\n") || null,
    file: loc?.[1] ?? null, line: loc ? Number(loc[2]) : null, dependency: missing?.[1] ?? null,
    timestamp: new Date().toISOString(), correlationId: randomUUID(), retryable: true,
    resolution: missing ? "Check the dependency installation and package manifest." : "Review the diagnostic output and correct the reported error.", logs,
  };
  failures.set(id, diagnostic);
  if (failures.size > 1000) failures.delete(failures.keys().next().value!);
  return diagnostic;
}
export function getPreviewFailure(id: string) { return failures.get(id) ?? null; }
export function clearPreviewFailure(id: string) { failures.delete(id); }
