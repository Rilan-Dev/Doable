# Agent experience milestone

Status **IN PROGRESS**. This is the baseline assessment at `c6172f2` on branch `feature/orbin-agent-experience-20261227`. See the [delivery evidence](orbin-agent-experience-evidence.md) for the implemented state and remaining gates. Production infrastructure is outside this milestone. All execution tests must use disposable workspaces and development credentials.

## Source references

The research package pins OpenCode `54fe816bffbf9c9ca9313c838850552b2c350488`, OpenHands Canvas `85ee9221e6d0e8677289851da1a8b769eba82bc6`, and the Software Agent SDK `b8fb8da272c4b3870142b25749a9587cb198a581`. The previous OpenCode reference is `990ce89a6a615c017e76714a9612e4e5ae9bcf53`.

OpenCode's `packages/desktop/crates/session-view/src/timeline/projection.rs` projects ordered events into stable rows and retains older spans. `packages/core/src/session/runner/publish-stream-event.ts` handles actual provider events. Its tool and permission behavior lives in `packages/core/src/tool/runtime.ts` and `packages/core/src/permission/`. OpenHands Canvas uses `src/components/conversation-events/chat/group-events.ts` to fold adjacent activity while retaining event order. The SDK's `openhands-sdk/openhands/sdk/conversation/event_store.py` uses a persistent, locked event log. Agent Server routes and the TypeScript client provide the remote conversation boundary. These references inform an independent implementation.

## Execution trace

The editor's `use-chat.ts` sends the authenticated request and decodes SSE. `use-chat-sse.ts` accumulates content and separately tracks tool cards. The authenticated chat route in `services/api/src/routes/chat/send-handler.ts` resolves the workspace provider and SDK session, constructs the prompt and tool set, and passes SDK events through `event-processor.ts` and `ai/sse-mapper.ts`. Tool authorization and execution occur in the server-side Copilot/docore tools, including MCP bridges. Results return to the SDK for continuation. `timeline-parts.ts` batches public parts into `ai_message_parts`; history loads them through `message-timeline.ts`. The live UI currently bypasses that projection until streaming ends. The SDK session store and approval journal retain separate private state. Preview and release paths remain build-based and use the existing project runtime and deployment services.

## Prioritized implementation matrix

| Feature | Upstream reference | Orbin location | Current behavior and gap | Approach and security | Required evidence | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Ordered live chat | OpenCode `session-view/.../timeline/projection.rs`; Canvas `group-events.ts` | `use-chat-sse.ts`, `chat-message.tsx`, `agent-timeline.tsx` | Live text and tools occupy separate sections; history uses ordered parts | Stream public parts into the same projection, correlate by call ID, preserve legacy rendering | Interleaved text, concurrent tools, replay and mobile tests | IN PROGRESS |
| Durable history | SDK `conversation/event_store.py` | `timeline-parts.ts`, `message-timeline.ts`, `ai_message_parts` | Batches persist public parts but live replay uses an expiring KV buffer; ingestion has no producer event identity | Retain ordered batches and scoped cursors, deduplicate safely, never replay tool effects | Refresh, restart, duplicates and cursor tests | IN PROGRESS |
| Tool presentation | OpenCode `session-view/.../tools/`; Canvas tool visualizers | `sse-mapper.ts`, `tool-call-card.tsx`, `agent-timeline.tsx` | Live cards match by name and history omits arguments and results | Match by ID; expose bounded redacted fields and explicit result status only | Concurrent same-name tools, redaction and failure tests | IN PROGRESS |
| Permissions and lifecycle | OpenCode `permission/`; SDK `security/confirmation_policy.py` | `agent-approvals.ts`, `agent-lifecycle.ts`, `docore` policy | Durable approval covers a limited tool set; uncertain executions require review | Preserve server authorization, execution claims and expiry; audit coverage before enabling more actions | Tenant denial, restart, expiry, no repeated effects | PARTIAL |
| Provider continuation | OpenCode `session/runner/`; SDK `agent/agent.py` | `provider-continuation.ts`, `session-manager.ts` | Provider fingerprint binds SDK session reuse; provider signatures live in SDK state | Keep private state server-side and reject incompatible bindings | Multi-step and restart with real configured provider | PARTIAL |
| Runtime boundary | OpenCode server protocol; SDK Agent Server `conversation_router.py` | `ai/engine-types.ts`, `providers/copilot-engine.ts` | Native runtime is coupled to SDK; no verified external runtime | Introduce a native boundary and feature-gate remote adapters until isolated execution and permissions are verified | Session, tool, continuation, cancel, history and permission integration | BLOCKED for external runtimes |
| MCP and skills | OpenCode `mcp/`, `skill/`, `instructions/` | `mcp/`, `ai/skills/`, `copilot-tool-loader.ts` | Existing server discovery and tool bridges; resource and reconnection parity unverified | Preserve scoped credentials and SSRF checks, audit per-tool policy and output | Discovery, invocation, errors, resource access and SSRF tests | PARTIAL |
| Project preview | Existing Orbin build runtime | `projects/`, framework adapters, `use-preview.ts` | Existing build-based preview and last-good artifact behavior | Preserve framework routing and test disposable projects | Next, Vite, JS, TS, TanStack Start and Router navigation and recovery | NOT YET VERIFIED |
| Preview deployment | OpenHands remote server; Vercel deployment documentation | `apps/web`, `services/api`, `packages/docore` | API and workspaces require persistent infrastructure; no Orbin Vercel project found in connected accounts | Use preview-scoped services and credentials; Vercel UI alone cannot establish agent readiness | Exact commit URL, isolated DB and runtime, authenticated browser run | BLOCKED pending isolated infrastructure |

## Release gate

The milestone remains in progress until a disposable authenticated request creates a page and navigation link, builds, renders and navigates on desktop and mobile, survives reload and restart, and has ordered saved chat. Verify real provider continuation, permission decisions, cancellation, tenant isolation and recovery. Record actual test results and commits below. A simulated provider or a successful frontend build cannot establish runtime readiness.

## Delivery evidence

The baseline gaps above guided the implementation. The [delivery evidence](orbin-agent-experience-evidence.md) records the current results. No production changes are authorized.
