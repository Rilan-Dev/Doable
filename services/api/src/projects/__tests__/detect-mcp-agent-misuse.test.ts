import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { handRolledMcpAgentViolation } from "../detect-mcp-agent-misuse.js";

const HANDROLLED_TOOLCALL_MARKERS = `
import { ai } from "@orbin/ai";
import { createOrbinClient } from "@orbin/sdk";
const orbin = createOrbinClient();
async function send(text) {
  let reply = "";
  for await (const t of ai.chat([{ role: "user", content: text }])) reply += t;
  if (reply.includes("[TOOL_CALL]")) {
    const m = reply.match(/\\[TOOL_CALL\\]([\\s\\S]*?)\\[\\/TOOL_CALL\\]/);
    const call = JSON.parse(m[1]);
    const res = await orbin.mcp.call(call.tool, call.args);
  }
}
`;

const HANDROLLED_REGEX_PARSE = `
import { ai } from "@orbin/ai";
import { createOrbinClient } from "@orbin/sdk";
const orbin = createOrbinClient();
async function send(text) {
  const { content: reply } = await ai.chatSync([{ role: "user", content: text }]);
  const jsonMatch = reply.match(/\\{[\\s\\S]*?"tool"[\\s\\S]*?\\}/);
  if (jsonMatch) {
    const parsed = JSON.parse(jsonMatch[0]);
    const r = await orbin.mcp.call(parsed.tool, parsed.args);
  }
}
`;

const USES_RUN_MCP_AGENT = `
import { runMcpAgent } from "@orbin/ai";
import { createOrbinClient } from "@orbin/sdk";
const orbin = createOrbinClient();
async function send(text) {
  const { answer } = await runMcpAgent({ mcp: orbin.mcp, prompt: text });
  return answer;
}
`;

const DASHBOARD_DIRECT = `
import { createOrbinClient } from "@orbin/sdk";
import { useEffect, useState } from "react";
const orbin = createOrbinClient();
function Cases() {
  const [cases, setCases] = useState([]);
  useEffect(() => {
    orbin.mcp.call("mcp_x_list_cases", {}).then(r => { if (r.success) setCases(r.data.cases); });
  }, []);
  return null;
}
`;

const PLAIN_AI_CHAT = `
import { ai } from "@orbin/ai";
async function send(text) {
  let reply = "";
  for await (const t of ai.chat([{ role: "user", content: text }])) reply += t;
  // also parses something unrelated
  const m = reply.match(/hello/); if (m) JSON.parse("{}");
  return reply;
}
`;

describe("handRolledMcpAgentViolation", () => {
  it("BLOCKS a hand-rolled loop using [TOOL_CALL] markers", () => {
    const v = handRolledMcpAgentViolation("src/components/ChatInterface.tsx", HANDROLLED_TOOLCALL_MARKERS);
    assert.ok(v && v.includes("runMcpAgent"), "should block and point to runMcpAgent");
  });

  it("BLOCKS a hand-rolled loop using regex + JSON.parse on the reply", () => {
    const v = handRolledMcpAgentViolation("src/components/ChatInterface.tsx", HANDROLLED_REGEX_PARSE);
    assert.ok(v && v.includes("runMcpAgent"));
  });

  it("ALLOWS an app that uses runMcpAgent", () => {
    assert.equal(handRolledMcpAgentViolation("src/components/ChatInterface.tsx", USES_RUN_MCP_AGENT), null);
  });

  it("ALLOWS a dashboard that calls orbin.mcp.call directly (no ai.chat)", () => {
    assert.equal(handRolledMcpAgentViolation("src/components/Cases.tsx", DASHBOARD_DIRECT), null);
  });

  it("ALLOWS plain AI chat with no MCP call", () => {
    assert.equal(handRolledMcpAgentViolation("src/components/Chat.tsx", PLAIN_AI_CHAT), null);
  });

  it("ignores non-source files", () => {
    assert.equal(handRolledMcpAgentViolation("README.md", HANDROLLED_TOOLCALL_MARKERS), null);
    assert.equal(handRolledMcpAgentViolation("src/index.css", HANDROLLED_REGEX_PARSE), null);
  });
});
