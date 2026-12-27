"use client";

import type { AgentTimelinePart, AgentApproval } from "@orbin/shared/types/agent-timeline";
import { renderMarkdown } from "./chat-message-helpers";
import { ApprovalCard } from "./approval-card";

/** Replay public parts in the same order in which the server recorded them. */
export function AgentTimeline({ parts, approvals, projectId, onResume }: {
  parts: AgentTimelinePart[]; approvals?: AgentApproval[]; projectId?: string | null; onResume?: (id: string) => void;
}) {
  return (
    <div className="space-y-2">
      {parts.map((part) => {
        if (part.type === "text") {
          return <div key={part.seq} className="prose-editor text-sm leading-relaxed text-foreground"
            dangerouslySetInnerHTML={{ __html: renderMarkdown(part.data) }} />;
        }
        if (part.type === "user_input_request") {
          return <div key={part.seq} className="rounded-md border border-border px-3 py-2 text-xs text-muted-foreground">
            Input requested · {part.data.prompt}
          </div>;
        }
        if (part.type === "approval_request") {
          const approval = approvals?.find(a => a.id === part.data.id) ?? part.data;
          return projectId ? <ApprovalCard key={part.seq} projectId={projectId} approval={approval} onResume={onResume} /> : null;
        }
        const { name, path, success, friendlyMessage } = part.data;
        return (
          <div key={part.seq} className="rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs">
            <span className={part.type === "tool_result" && success === false ? "text-red-500" : "text-muted-foreground"}>
              {part.type === "tool_call" ? "Tool started" : success === false ? "Tool failed" : "Tool finished"}
            </span>
            <span className="ml-2 font-medium">{name}</span>
            {path && <span className="ml-2 break-all text-muted-foreground">{path}</span>}
            {friendlyMessage && <div className="mt-1 text-muted-foreground">{friendlyMessage}</div>}
          </div>
        );
      })}
    </div>
  );
}
