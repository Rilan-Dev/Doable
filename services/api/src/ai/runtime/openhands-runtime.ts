import { createHash } from "node:crypto";
import { type AgentSessionSpec } from "./agent-runtime.js";
import {
  ScopedRemoteRuntime, arrayValue, objectValue, stringValue, remoteToolPart,
  type RemotePart, type RemoteSnapshot,
} from "./scoped-remote-runtime.js";
import { redactToolText } from "../tool-display.js";

/** Agent Server protocol at b8fb8da. This adapter remains unregistered until
 * a dedicated Agent Server and its isolation policies have been verified. */
export class OpenHandsRuntime extends ScopedRemoteRuntime {
  readonly kind = "openhands";
  readonly capabilities = { pause: true, approvals: true, history: true };

  protected async createRemote(_spec: AgentSessionSpec) {
    if (!this.scope.agentProfile || !this.scope.maxBudgetUsd || !Number.isFinite(this.scope.maxBudgetUsd) || this.scope.maxBudgetUsd <= 0) {
      throw new Error("An isolated OpenHands agent profile and budget are required.");
    }
    const info = await this.request("/api/conversations", "POST", {
      agent_profile_id: this.scope.agentProfile,
      workspace: { kind: "LocalWorkspace", working_dir: this.scope.remoteDirectory },
      confirmation_policy: { kind: "AlwaysConfirm" },
      max_iterations: 80, max_budget_per_run: this.scope.maxBudgetUsd,
      tags: { orbinproject: this.scope.projectId, orbinuser: this.scope.userId },
    });
    return stringValue(info.id);
  }

  protected async verifyRemote(id: string) {
    const info = await this.request("/api/conversations/" + id);
    const tags = objectValue(info.tags), workspace = objectValue(info.workspace);
    const policy = objectValue(info.confirmation_policy);
    if (info.id !== id || tags.orbinproject !== this.scope.projectId || tags.orbinuser !== this.scope.userId ||
      workspace.kind !== "LocalWorkspace" || workspace.working_dir !== this.scope.remoteDirectory ||
      policy.kind !== "AlwaysConfirm" || typeof info.max_iterations !== "number" || info.max_iterations > 80 ||
      !this.scope.maxBudgetUsd || typeof info.max_budget_per_run !== "number" || info.max_budget_per_run > this.scope.maxBudgetUsd) {
      throw new Error("Agent conversation access denied.");
    }
    if (this.scope.model && objectValue(objectValue(info.agent).llm).model !== this.scope.model) {
      throw new Error("Agent conversation model does not match its configured profile.");
    }
  }

  protected async snapshot(id: string): Promise<RemoteSnapshot> {
    const info = await this.request("/api/conversations/" + id);
    const events: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      // Agent Server caps this endpoint at 100 events per page.
      const query = new URLSearchParams({ limit: "100", sort_order: "TIMESTAMP" });
      if (cursor) query.set("page_id", cursor);
      const result = await this.request("/api/conversations/" + id + "/events/search?" + query);
      events.push(...arrayValue(result.items));
      cursor = stringValue(result.next_page_id) || undefined;
      if (!cursor) break;
      if (page === 19) throw new Error("Agent history exceeds the replay limit.");
    }
    const parts: RemotePart[] = [];
    const actions = new Map<string, string>();
    const pending = new Map<string, string>();
    let finishReason: RemoteSnapshot["finishReason"];
    for (const value of events) {
      const event = objectValue(value), eventId = stringValue(event.id);
      if (!eventId) continue;
      if (event.kind === "MessageEvent" && event.source === "agent") {
        const message = objectValue(event.llm_message);
        if (message.role !== "assistant") continue;
        for (const [index, content] of arrayValue(message.content).entries()) {
          const item = objectValue(content);
          if (item.type === "text") parts.push({ key: eventId + ":" + index, text: stringValue(item.text) });
        }
      } else if (event.kind === "ActionEvent" && event.action) {
        const action = objectValue(event.action), call = objectValue(event.tool_call);
        const name = stringValue(call.name) || stringValue(action.kind) || "tool";
        actions.set(eventId, name);
        pending.set(eventId, name);
        let args: unknown = action;
        if (typeof call.arguments === "string") {
          try { args = JSON.parse(call.arguments); } catch { /* use the action fields */ }
        }
        parts.push(remoteToolPart("tool_call", eventId, name, args));
      } else if (event.kind === "ObservationEvent" || event.kind === "AgentErrorEvent" || event.kind === "UserRejectObservation") {
        const actionId = stringValue(event.action_id), name = actions.get(actionId) || stringValue(event.tool_name);
        if (!actionId || !name) continue;
        pending.delete(actionId);
        parts.push(remoteToolPart("tool_result", actionId, name, event.observation ?? event.error ?? event.reason));
      } else if (event.kind === "ConfirmationDecisionEvent") {
        // A decision is not evidence that a tool ran. Its result is a separate event.
        for (const actionId of arrayValue(event.action_ids)) if (typeof actionId === "string") pending.delete(actionId);
      } else if (event.kind === "ConversationErrorEvent") {
        const code = stringValue(event.code);
        if (/MaxBudgetReached|budget.limit/i.test(code)) finishReason = "budget_limit";
        if (/MaxIterations|step.limit|iteration.limit/i.test(code)) finishReason = "step_limit";
        parts.push({ key: "error:" + eventId, event: { type: "error", message: redactToolText(stringValue(event.detail), 1000) } });
      }
    }
    const status = stringValue(info.execution_status);
    const state = info.run_active || status === "running" ? "running"
      : status === "waiting_for_confirmation" || status === "paused" ? "paused"
      : status === "finished" ? "completed"
      : status === "error" || status === "stuck" ? "failed" : "unknown";
    const ids = [...pending.keys()].sort();
    // The server accepts a decision for the whole pending batch. Bind the
    // approval to that exact batch and recheck it immediately before replying.
    const batch = createHash("sha256").update(JSON.stringify(ids)).digest("hex");
    const approvals = status === "waiting_for_confirmation" && ids.length
      ? [{ id: batch, name: ids.length === 1 ? pending.get(ids[0]!)! : "All pending tool actions" }] : [];
    const lastDecision = [...events].reverse().map(objectValue).find(e => e.kind === "ConfirmationDecisionEvent");
    const decisionIndex = lastDecision ? events.indexOf(lastDecision) : -1;
    const resumable = status === "idle" && !!lastDecision && lastDecision.decision === "rejected" &&
      events.slice(decisionIndex + 1).map(objectValue).every(e => e.kind === "UserRejectObservation");
    return { parts, state, approvals, resumable, revision: events.map(e => stringValue(objectValue(e).id)).join("|"),
      ...(finishReason ? { finishReason } : {}) };
  }

  protected async startRemote(id: string, prompt: string) {
    await this.request("/api/conversations/" + id + "/events", "POST", {
      role: "user", content: [{ type: "text", text: prompt }], run: true,
    });
  }
  protected async stopRemote(id: string) { await this.request("/api/conversations/" + id + "/interrupt", "POST", {}); }
  protected async pauseRemote(id: string) { await this.request("/api/conversations/" + id + "/pause", "POST", {}); }
  protected async continueRemote(id: string) { await this.request("/api/conversations/" + id + "/run", "POST", {}); }
  protected async answerRemote(id: string, _requestId: string, approve: boolean) {
    await this.request("/api/conversations/" + id + "/events/respond_to_confirmation", "POST", {
      accept: approve, reason: approve ? "Approved in Orbin" : "Denied in Orbin",
    });
  }
}
