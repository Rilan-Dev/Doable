/**
 * True when a streamed chunk carries no information at all.
 *
 * Deliberately narrow so nothing meaningful is ever dropped:
 *   - a terminal chunk has a finish_reason            -> kept
 *   - an opening chunk has delta.role                 -> kept
 *   - a usage chunk (stream_options.include_usage)    -> kept
 *   - `choices: []` (usage-only shape)                -> kept
 * Only a single choice with an empty delta AND no finish_reason is dropped,
 * which is exactly the keepalive shape and is a no-op for any compliant
 * client regardless of which gateway produced it.
 */
function isNoOpChunk(payload: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return false; // not JSON — never drop
  }
  if (typeof parsed !== "object" || parsed === null) return false;
  const obj = parsed as Record<string, unknown>;
  if (obj.usage != null) return false;
  const choices = obj.choices;
  if (!Array.isArray(choices) || choices.length !== 1) return false;
  const choice = choices[0] as Record<string, unknown> | undefined;
  if (!choice) return false;
  if (choice.finish_reason != null) return false;
  const delta = choice.delta;
  if (delta == null) return true;
  if (typeof delta !== "object") return false;
  return Object.keys(delta as Record<string, unknown>).length === 0;
}

/**
 * Strip no-op chunks from an SSE byte stream.
 *
 * Buffers by line because a chunk boundary can split an SSE frame; anything
 * that is not a `data:` line (comments, blank separators, `[DONE]`) is
 * forwarded untouched.
 */
export function filterKeepalives(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let dropped = 0;

  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        // Keep the trailing partial line in the buffer.
        const lastNewline = buffer.lastIndexOf("\n");
        if (lastNewline === -1) return;
        const ready = buffer.slice(0, lastNewline + 1);
        buffer = buffer.slice(lastNewline + 1);

        let out = "";
        // split() includes an empty trailing element for the final newline.
        // It is not a separate SSE line. Adding it would insert a blank frame
        // boundary whenever a network chunk ends between event: and data:.
        for (const line of ready.slice(0, -1).split("\n")) {
          if (!line.startsWith("data:")) {
            out += line + "\n";
            continue;
          }
          const payload = line.slice(5).trim();
          if (payload !== "[DONE]" && isNoOpChunk(payload)) {
            dropped++;
            continue; // drop the frame's data line
          }
          out += line + "\n";
        }
        if (out) controller.enqueue(encoder.encode(out));
      },
      flush(controller) {
        if (buffer) controller.enqueue(encoder.encode(buffer));
        if (dropped > 0) {
          console.log(`[CompatProxy] dropped ${dropped} no-op/keepalive chunk(s)`);
        }
      },
    }),
  );
}

export function normalizeCompatStream(body: ReadableStream<Uint8Array>, path: string): ReadableStream<Uint8Array> {
  return /\/responses\/?$/.test(path) ? body : filterKeepalives(body);
}
