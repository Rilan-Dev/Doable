import { redactToolText } from "./tool-display.js";
import { scrubSecrets } from "../tracing/secret-patterns.js";

const PRIVATE_FIELD = /^(?:reasoning(?:content|text|details)?|thinking(?:content|text)?|chainofthought|signature|encrypt(?:ed|edcontent)|privatemetadata|providermetadata|providerstate)$/i;
const SECRET_FIELD = /(?:apikey|token|password|passwd|secrets?|authorization|cookies?|credentials?|privatekey|headers|signature|encryptedcontent)$/i;
const normalized = (key: string) => key.replace(/[^a-z0-9]/gi, "");

/** Traces are broadcast, stored and logged. Remove private provider state at
 * the source before any of those consumers receive it. */
function clean(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try { return JSON.stringify(clean(JSON.parse(trimmed), depth + 1)); } catch { /* plain text */ }
    }
    return redactToolText(scrubSecrets(value), 32_000);
  }
  if (Array.isArray(value)) return value.slice(0, 100).map(item => clean(item, depth + 1));
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const privateBlock = /reasoning|thinking|chain.?of.?thought/i.test(String(record.type ?? record.kind ?? ""));
  return Object.fromEntries(Object.entries(record).slice(0, 100).map(([key, item]) => {
    const field = normalized(key);
    if (PRIVATE_FIELD.test(field) || SECRET_FIELD.test(field) || key === "_mcpTrace" ||
      (privateBlock && /^(?:text|content|summary|data)$/i.test(field))) return [key, "[redacted]"];
    return [key, clean(item, depth + 1)];
  }));
}

export function redactTraceData(type: string, data: unknown): unknown {
  const d = data && typeof data === "object" ? data as Record<string, unknown> : {};
  if (type === "thinking_delta") return { chars: d.chars, total_thinking_chars: d.total_thinking_chars };
  if (type === "sdk_event" && /reasoning|thinking/i.test(String(d.sdk_type ?? ""))) {
    return { seq: d.seq, sdk_type: d.sdk_type };
  }
  if (type === "sse_emit" && /thinking|reasoning/i.test(String(d.sse_type ?? ""))) {
    return { sse_type: d.sse_type };
  }
  return clean(data);
}
