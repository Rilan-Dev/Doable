import { ChannelTokenRouter, mapEventToSSE } from "../sse-mapper.js";
import { sanitizeText } from "../tool-messages.js";
import { redactToolText } from "../tool-display.js";
import type { AgentRuntimeEvent } from "./agent-runtime.js";

/** Projects SDK events without exposing reasoning or provider metadata. */
export class NativeEventProjection {
  private readonly channels = new ChannelTokenRouter();
  private readonly names = new Map<string, string>();
  private messageId: string | undefined;
  private deltaLength = 0;

  push(event: Record<string, unknown>): AgentRuntimeEvent[] {
    const type = String(event.type ?? "");
    const data = event.data && typeof event.data === "object" ? event.data as Record<string, unknown> : {};
    const messageId = typeof data.messageId === "string" ? data.messageId : undefined;
    if (type === "assistant.message_delta" || type === "assistant.streaming_delta") {
      if (messageId && messageId !== this.messageId) { this.messageId = messageId; this.deltaLength = 0; }
      const delta = data.deltaContent ?? data.content ?? data.delta;
      if (typeof delta !== "string") return [];
      this.deltaLength += delta.length;
      return this.visible(delta);
    }
    if (type === "assistant.message") {
      if (messageId && this.messageId && messageId !== this.messageId) this.deltaLength = 0;
      const content = typeof data.content === "string" ? data.content : "";
      const remainder = content.slice(this.deltaLength);
      this.messageId = messageId ?? this.messageId;
      this.deltaLength = Math.max(this.deltaLength, content.length);
      return this.visible(remainder);
    }
    if (!/^(?:tool\.|external_tool\.|session\.error$)/.test(type)) return [];
    const mapped = mapEventToSSE(event);
    if (!mapped) return [];
    if (mapped.type === "error" && typeof mapped.data === "string") {
      return [{ type: "error", message: redactToolText(mapped.data, 1000) }];
    }
    if ((mapped.type !== "tool_call" && mapped.type !== "tool_result") || !mapped.data || typeof mapped.data !== "object") return [];
    const details = mapped.data as Record<string, unknown>;
    const callId = typeof details.toolCallId === "string" ? details.toolCallId : undefined;
    const name = typeof details.name === "string" ? details.name : callId ? this.names.get(callId) : undefined;
    if (!name) return [];
    if (callId && mapped.type === "tool_call") this.names.set(callId, name);
    const { name: _name, toolCallId: _id, ...safeDetails } = details;
    return [{ type: mapped.type, name: redactToolText(name, 200), callId, details: safeDetails }];
  }

  private visible(raw: string): AgentRuntimeEvent[] {
    return this.channels.process(raw).flatMap(chunk => chunk.type === "text"
      ? [{ type: "text" as const, text: sanitizeText(chunk.content) }].filter(part => part.text.length > 0) : []);
  }

  finish(): AgentRuntimeEvent[] {
    return this.channels.flush().flatMap(chunk => chunk.type === "text"
      ? [{ type: "text" as const, text: sanitizeText(chunk.content) }].filter(part => part.text.length > 0) : []);
  }
}
