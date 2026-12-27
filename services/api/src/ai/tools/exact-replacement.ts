export type ReplacementResult = { ok: true; content: string; occurrences: number } | { ok: false; error: string };

export function replaceExact(content: string, oldText: string, newText: string, all = false): ReplacementResult {
  if (!oldText) return { ok: false, error: "old_string must contain exact, non-empty text from the file." };
  const occurrences = content.split(oldText).length - 1;
  if (!occurrences) return { ok: false, error: "old_string was not found. Re-read the file before retrying." };
  if (occurrences > 1 && !all) return { ok: false, error: `Found ${occurrences} matches. Provide more context or set replace_all=true.` };
  return { ok: true, content: all ? content.replaceAll(oldText, () => newText) : content.replace(oldText, () => newText),
    occurrences: all ? occurrences : 1 };
}
