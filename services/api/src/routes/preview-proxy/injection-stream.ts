/**
 * One injection task: looks for a marker in the streamed body and inserts
 * `snippet` either before or after the matched marker. `patterns` is a
 * priority-ordered list of alternatives — the first matching pattern wins
 * (so callers can express fallbacks like "before </head> OR before <body>").
 */
type InjectionTask = {
  patterns: { regex: RegExp; insertBefore: boolean }[];
  snippet: string;
  /**
   * Optional in-place rewrite applied to the text emitted BEFORE this task's
   * marker (and to the buffered text on the overflow/EOF fallback). Lets a task
   * transform the region it consumes — e.g. de-async the TanStack client-entry
   * <script> that lives in <head> — without buffering the whole document. Must
   * be a pure, length-tolerant string transform; other tasks are unaffected.
   */
  rewriteBefore?: (text: string) => string;
};

/**
 * Build a TransformStream that performs in-stream HTML injection without
 * buffering the entire response body. For each task in order:
 *
 *   - Buffer chunks until ANY of the task's patterns matches, OR the
 *     buffer exceeds 64KiB, OR the upstream stream ends.
 *   - On match: emit (text-before-marker) + snippet, leave the rest in
 *     the buffer, advance to the next task (the next task may match
 *     against the same remaining buffer immediately).
 *   - On overflow / EOF without a marker, pass through the remaining HTML.
 *     Inserting at an arbitrary byte boundary can split an inline script.
 *
 * Once all tasks complete, subsequent chunks pass through as raw bytes,
 * preserving streaming SSR semantics.
 */
export function makeInjectionStream(
  tasks: InjectionTask[],
): TransformStream<Uint8Array, Uint8Array> {
  let taskIdx = 0;
  let buffered = "";
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const MAX_BUFFER = 64 * 1024;

  function tryInject(
    controller: TransformStreamDefaultController<Uint8Array>,
    atEof: boolean,
  ): void {
    while (taskIdx < tasks.length) {
      const task = tasks[taskIdx];
      if (!task) break;
      let matched: { idx: number; len: number; insertBefore: boolean } | null = null;
      for (const { regex, insertBefore } of task.patterns) {
        const m = buffered.match(regex);
        if (m && typeof m.index === "number") {
          matched = { idx: m.index, len: m[0].length, insertBefore };
          break;
        }
      }
      if (matched) {
        const insertAt = matched.insertBefore ? matched.idx : matched.idx + matched.len;
        const before = buffered.slice(0, insertAt);
        const after = buffered.slice(insertAt);
        const rewritten = task.rewriteBefore ? task.rewriteBefore(before) : before;
        controller.enqueue(encoder.encode(rewritten + task.snippet));
        buffered = after;
        taskIdx++;
        continue;
      }
      if (atEof || buffered.length >= MAX_BUFFER) {
        // The boundary may be inside a Next.js flight script. Never inject
        // markup here or attempt later tasks at an unknown parser position.
        controller.enqueue(encoder.encode(buffered));
        buffered = "";
        taskIdx = tasks.length;
        continue;
      }
      return;
    }
  }

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (taskIdx >= tasks.length) {
        const decoded = decoder.decode(chunk, { stream: true });
        if (decoded) controller.enqueue(encoder.encode(decoded));
        return;
      }
      buffered += decoder.decode(chunk, { stream: true });
      tryInject(controller, false);
      if (taskIdx >= tasks.length && buffered.length > 0) {
        controller.enqueue(encoder.encode(buffered));
        buffered = "";
      }
    },
    flush(controller) {
      buffered += decoder.decode();
      tryInject(controller, true);
      if (buffered.length > 0) {
        controller.enqueue(encoder.encode(buffered));
        buffered = "";
      }
    },
  });
}

