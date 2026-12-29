"use client";

import { isValidElement, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChatCodeBlock } from "./chat-code-block";

// Stable component identities retain copy-button focus during streamed updates.
const components: Components = {
      pre({ children }) {
        const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : null;
        const language = /(?:^|\s)language-([^\s]+)/.exec(code?.props.className ?? "")?.[1] ?? "plaintext";
        return <ChatCodeBlock text={String(code?.props.children ?? "").replace(/\n$/, "")} language={language} diff={language === "diff"} />;
      },
      a({ href, children }) {
        const external = !!href && /^https?:\/\//i.test(href);
        return <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{children}</a>;
      },
      table({ children }) {
        return <div className="overflow-x-auto"><table>{children}</table></div>;
      },
      img({ src, alt }) {
        return <img src={src} alt={alt ?? ""} loading="lazy" className="max-w-full rounded-md" />;
      },
};

/** Render CommonMark and GFM without executing HTML supplied by a message. */
export function ChatMarkdown({ text }: { text: string }) {
  return <div className="prose-chat">
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>{text}</ReactMarkdown>
  </div>;
}
