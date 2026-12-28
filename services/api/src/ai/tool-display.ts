const SECRET_KEY = /(?:api.?key|access.?token|refresh.?token|token|password|passwd|secret|authorization|cookie|credential|signature|private.?key|headers)/i;
const MAX_TEXT = 12_000;

/** Bound and redact material before it crosses the public chat boundary. */
export function redactToolText(value: string, limit = MAX_TEXT): string {
  return value
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi, "[redacted]")
    .replace(/\b(?:sk-[\w-]{10,}|gh[pousr]_[\w]{15,}|github_pat_[\w]{15,}|xox[baprs]-[\w-]{10,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, "[redacted]")
    .replace(/(authorization\s*[:=]\s*(?:bearer\s+|basic\s+)?)[^\s,;"']+/gi, "$1[redacted]")
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|token)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[redacted]")
    .replace(/(\b(?:password|passwd)\s+)(?:'(?:''|[^'])*'|"(?:\\.|[^"])*")/gi, "$1[redacted]")
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, "$1[redacted]@")
    .slice(0, limit);
}

function publicValue(value: unknown, depth: number): unknown {
  if (depth > 4) return "[truncated]";
  if (typeof value === "string") return redactToolText(value, 4000);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 30).map(v => publicValue(v, depth + 1));
  if (!value || typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value).slice(0, 30)
    .filter(([key]) => !SECRET_KEY.test(key) && !key.startsWith("_"))
    .map(([key, v]) => [key, publicValue(v, depth + 1)])
    .filter(([, v]) => v !== undefined));
}

export function publicToolInput(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const result = publicValue(value, 0) as Record<string, unknown>;
  return Object.keys(result).length ? result : undefined;
}

export function publicToolOutput(value: unknown): string | undefined {
  if (value && typeof value === "object") {
    const r = value as Record<string, unknown>;
    const primary = r.textResultForLlm ?? r.output ?? r.content;
    const streams = [r.stdout, r.stderr].filter((v): v is string => typeof v === "string" && v.length > 0);
    value = primary ?? (streams.length ? streams.join("\n") : r.error ?? r.message);
  }
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") return JSON.stringify(publicValue(parsed, 0), null, 2).slice(0, MAX_TEXT);
    } catch { /* plain text */ }
    return redactToolText(value);
  }
  if (value && typeof value === "object") return JSON.stringify(publicValue(value, 0), null, 2).slice(0, MAX_TEXT);
  return undefined;
}
