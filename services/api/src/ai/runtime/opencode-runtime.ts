import { randomBytes } from "node:crypto";
import { AgentRuntimeCapabilityError, type AgentSessionSpec } from "./agent-runtime.js";
import {
  ScopedRemoteRuntime, arrayValue, objectValue, stringValue, remoteToolPart,
  type RemotePart, type RemoteSnapshot,
} from "./scoped-remote-runtime.js";

/** OpenCode server protocol at 54fe816. Experimental and unregistered until
 * a dedicated, isolated server passes real execution and permission tests. */
export class OpenCodeRuntime extends ScopedRemoteRuntime {
  readonly kind = "opencode";
  readonly capabilities = { pause: false, approvals: true, history: true };

  protected async createRemote(_spec: AgentSessionSpec) {
    let model: { providerID: string; id: string; variant?: string } | undefined;
    if (this.scope.model) {
      const match = /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(this.scope.model);
      if (!match) throw new Error("Invalid configured OpenCode model.");
      model = { providerID: match[1]!, id: match[2]!, ...(match[3] ? { variant: match[3] } : {}) };
    }
    const result = await this.request("/api/session", "POST", {
      location: { directory: this.scope.remoteDirectory },
      metadata: { orbinproject: this.scope.projectId, orbinuser: this.scope.userId },
      ...(model ? { model } : {}),
      ...(this.scope.agentProfile ? { agent: this.scope.agentProfile } : {}),
      permissions: [{ action: "*", resource: "*", effect: "ask" }],
    });
    return stringValue(objectValue(result.data).id);
  }

  protected async verifyRemote(id: string) {
    const info = objectValue((await this.request("/api/session/" + id)).data);
    const location = objectValue(info.location), metadata = objectValue(info.metadata);
    const rules = arrayValue(info.permissions);
    const lastRule = objectValue(rules.at(-1));
    const model = objectValue(info.model);
    // OpenCode resolves an omitted variant to its explicit "default" value.
    // Treat those two representations as the same model selection.
    const actualModel = model.providerID && model.id
      ? String(model.providerID) + "/" + String(model.id) +
        (model.variant && model.variant !== "default" ? "#" + String(model.variant) : "") : "";
    const expectedModel = this.scope.model?.replace(/#default$/, "");
    if (info.id !== id || location.directory !== this.scope.remoteDirectory ||
      metadata.orbinproject !== this.scope.projectId || metadata.orbinuser !== this.scope.userId ||
      lastRule.action !== "*" || lastRule.resource !== "*" || lastRule.effect !== "ask" ||
      (expectedModel && actualModel !== expectedModel) ||
      (this.scope.agentProfile && info.agent !== this.scope.agentProfile)) {
      throw new Error("Agent session access denied.");
    }
  }

  protected async snapshot(id: string): Promise<RemoteSnapshot> {
    const messages: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const query = new URLSearchParams({ limit: "200" });
      if (cursor) query.set("cursor", cursor);
      else query.set("order", "asc");
      const response = await this.request("/api/session/" + id + "/message?" + query);
      messages.push(...arrayValue(response.data));
      cursor = stringValue(objectValue(response.cursor).next) || undefined;
      if (!cursor) break;
      if (page === 19) throw new Error("Agent history exceeds the replay limit.");
    }
    const pending = arrayValue((await this.request("/api/session/" + id + "/permission")).data)
      .map(objectValue).filter(p => p.sessionID === id && typeof p.id === "string")
      .map(p => ({ id: stringValue(p.id), name: stringValue(p.action) || "Permission" }));
    const active = objectValue((await this.request("/api/session/active")).data);
    const parts: RemotePart[] = [];
    let lastUser = -1, lastIdle = -1, outcome = "";
    for (const [index, value] of messages.entries()) {
      const message = objectValue(value), mid = stringValue(message.id);
      if (!mid) continue;
      if (message.type === "user") lastUser = index;
      if (message.type === "idle") { lastIdle = index; outcome = stringValue(message.outcome); }
      if (message.type !== "assistant") continue;
      for (const [i, value] of arrayValue(message.content).entries()) {
        const part = objectValue(value), key = mid + ":" + i;
        if (part.type === "text") parts.push({ key, text: stringValue(part.text) });
        if (part.type !== "tool" || !stringValue(part.id) || !stringValue(part.name)) continue;
        const callId = stringValue(part.id), name = stringValue(part.name), state = objectValue(part.state);
        parts.push(remoteToolPart("tool_call", callId, name, state.input));
        if (state.status === "completed" || state.status === "error") {
          parts.push(remoteToolPart("tool_result", callId, name, state.content ?? state.error));
        }
      }
    }
    const state = pending.length ? "paused" : active[id] ? "running" : lastIdle > lastUser
      ? outcome === "succeeded" ? "completed" : outcome === "interrupted" ? "cancelled" : "failed"
      : "unknown";
    return { parts, approvals: pending, state, revision: messages.map(m => stringValue(objectValue(m).id)).join("|") };
  }

  protected async startRemote(id: string, prompt: string) {
    await this.request("/api/session/" + id + "/prompt", "POST", {
      id: "msg_" + randomBytes(16).toString("hex"), text: prompt,
    });
  }
  protected async stopRemote(id: string) { await this.request("/api/session/" + id + "/interrupt", "POST", {}); }
  protected async pauseRemote(_id: string): Promise<void> { throw new AgentRuntimeCapabilityError("pause"); }
  protected async answerRemote(id: string, requestId: string, approve: boolean) {
    if (!/^[a-zA-Z0-9_-]+$/.test(requestId)) throw new Error("Invalid permission request.");
    await this.request("/api/session/" + id + "/permission/" + requestId + "/reply", "POST", {
      decision: approve ? "once" : "reject",
    });
  }
}
