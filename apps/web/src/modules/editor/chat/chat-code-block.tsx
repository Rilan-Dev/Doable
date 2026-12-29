"use client";

import { useState } from "react";
import { Check, Clipboard } from "lucide-react";

function jsonCode(text: string) {
  if (text.length > 60000) return text;
  const tokens = /"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const start = match.index!;
    if (start > end) parts.push(text.slice(end, start));
    const token = match[0];
    let next = start + token.length;
    while (next < text.length && /\s/.test(text[next]!)) next++;
    const key = token.startsWith('"') && text[next] === ":";
    const color = key ? "text-sky-700 dark:text-sky-300" : token.startsWith('"')
      ? "text-emerald-700 dark:text-emerald-300" : "text-violet-700 dark:text-violet-300";
    parts.push(<span key={start} className={color}>{token}</span>);
    end = start + token.length;
  }
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}

/** A bounded, copyable block for Markdown and tool input/output. */
export function ChatCodeBlock({ text, language = "plaintext", diff = false }: {
  text: string; language?: string; diff?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { setCopied(false); }
  }
  return <div className="min-w-0 overflow-hidden rounded-md border border-border bg-muted/35 text-foreground">
    <div className="flex items-center justify-between border-b border-border px-3 py-1 text-[11px] text-muted-foreground">
      <span>{language}</span>
      <button type="button" onClick={() => void copy()} aria-label={copied ? "Copied" : "Copy code"}
        className="rounded p-1 hover:text-foreground focus-visible:outline focus-visible:outline-2">
        {copied ? <Check className="h-3.5 w-3.5" /> : <Clipboard className="h-3.5 w-3.5" />}
      </button>
    </div>
    <pre className="max-h-72 overflow-auto whitespace-pre p-3 text-xs leading-relaxed"><code>
      {diff ? text.split("\n").map((line, i) => <span key={i} className={line.startsWith("+") ? "text-green-600 dark:text-green-400" : line.startsWith("-") ? "text-red-600 dark:text-red-400" : ""}>{line}{"\n"}</span>) : language === "json" ? jsonCode(text) : text}
    </code></pre>
  </div>;
}
