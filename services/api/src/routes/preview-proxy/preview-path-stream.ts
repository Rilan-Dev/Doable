/** Rewrite HTML attributes while leaving script and style contents untouched. */
export function makePreviewPathRewriteStream(projectId: string): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const prefix = "/preview/" + projectId;
  let pending = "";
  let raw: string | null = null;
  let comment = false;

  function rewriteTag(tag: string): string {
    // Match complete attributes so text inside another quoted attribute is
    // never mistaken for a URL. Preserve the original spelling and spacing.
    return tag.replace(/(\s+)([^\s=/>]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/g,
      (all, space: string, name: string, equals: string, value: string) => {
        if (/^style$/i.test(name)) {
          const style = value.replace(/url\((\s*(?:&quot;|&#x27;|&#39;|["'])?)(\/(?!\/|preview\/))/gi,
            (_match, quote: string) => "url(" + quote + prefix + "/");
          return space + name + equals + style;
        }
        if (!/^(src|href|poster)$/i.test(name) || !/^["']\/(?!\/|preview\/)/i.test(value)) return all;
        return space + name + equals + value[0] + prefix + value.slice(1);
      });
  }

  function consume(final: boolean): string {
    let output = "";
    while (pending.length) {
      if (comment) {
        const end = pending.indexOf("-->");
        if (end < 0) {
          const n = final ? pending.length : Math.max(0, pending.length - 2);
          output += pending.slice(0, n); pending = pending.slice(n); break;
        }
        output += pending.slice(0, end + 3); pending = pending.slice(end + 3); comment = false; continue;
      }
      if (raw) {
        const closing = new RegExp("</" + raw + "\\s*>", "i").exec(pending);
        if (!closing) {
          const n = final ? pending.length : Math.max(0, pending.length - 32);
          output += pending.slice(0, n); pending = pending.slice(n); break;
        }
        const end = closing.index + closing[0].length;
        output += pending.slice(0, end); pending = pending.slice(end); raw = null; continue;
      }
      const open = pending.indexOf("<");
      if (open < 0) { output += pending; pending = ""; break; }
      output += pending.slice(0, open); pending = pending.slice(open);
      if (pending.startsWith("<!--")) { output += "<!--"; pending = pending.slice(4); comment = true; continue; }
      if (!final && pending.length < 4 && "<!--".startsWith(pending)) break;
      if (!/^<\/?[a-z!]/i.test(pending)) {
        if (!final && pending.length < 3) break;
        output += "<"; pending = pending.slice(1); continue;
      }
      let quote = "", end = -1;
      for (let i = 1; i < pending.length; i++) {
        const c = pending[i];
        if (quote) { if (c === quote) quote = ""; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === ">") { end = i; break; }
      }
      if (end < 0) {
        if (final) { output += pending; pending = ""; }
        break;
      }
      const tag = pending.slice(0, end + 1);
      const rawStart = /^<(script|style|textarea|title)(?:\s|>)/i.exec(tag);
      if (rawStart?.[1] && !/\/\s*>$/.test(tag)) raw = rawStart[1].toLowerCase();
      output += rewriteTag(tag);
      pending = pending.slice(end + 1);
    }
    return output;
  }
  return new TransformStream({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const text = consume(false);
      if (text) controller.enqueue(encoder.encode(text));
    },
    flush(controller) {
      pending += decoder.decode();
      const text = consume(true);
      if (text) controller.enqueue(encoder.encode(text));
    },
  });
}
