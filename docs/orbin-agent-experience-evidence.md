# Orbin agent experience delivery evidence

Status **IN PROGRESS**. The implementation is on `feature/orbin-agent-experience-20261227`, based on `c6172f2`. Local tests cover the integrated sidebar and several execution boundaries. The live provider, remote runtimes and Vercel release gate remain blocked. No production environment, database, DNS, containers or deployment settings were changed.

## Architecture and source mapping

| Reference | Orbin implementation |
| --- | --- |
| OpenCode `54fe816bffbf9c9ca9313c838850552b2c350488`, `packages/desktop/crates/session-view/src/timeline/projection.rs` and `packages/core/src/session/runner/publish-stream-event.ts` | `packages/shared/src/agent-timeline-projection.ts`, `services/api/src/routes/chat/timeline-parts.ts` and `apps/web/src/modules/editor/chat/agent-timeline.tsx` preserve ordered public parts and correlate tool calls by ID. |
| OpenCode `packages/core/src/tool/runtime.ts` and `packages/core/src/permission/` | `services/api/src/routes/chat/agent-approvals.ts`, `agent-tool-journal.ts` and `execution-journal.ts` retain server authorization and claim side effects before execution. |
| OpenHands Canvas `85ee9221e6d0e8677289851da1a8b769eba82bc6`, `src/components/conversation-events/chat/group-events.ts` | The editor projects real text and tool events in chronological order. The main sidebar and restored history share the timeline renderer. |
| OpenHands SDK `b8fb8da272c4b3870142b25749a9587cb198a581`, `openhands-sdk/openhands/sdk/conversation/event_store.py` and Agent Server conversation routes | `services/api/src/ai/runtime/agent-runtime.ts`, `scoped-remote-runtime.ts`, `opencode-runtime.ts` and `openhands-runtime.ts` provide the adapter boundary and experimental server transports. |

The previous OpenCode reference is `990ce89a6a615c017e76714a9612e4e5ae9bcf53`. The implementation is independently written. The [baseline audit](orbin-agent-experience-audit.md) records the original gaps. The [tool inventory](orbin-agent-tool-inventory.md) identifies active schemas, dynamic sources and remaining policy gaps.

The chat route resolves the authenticated project and session, passes native SDK events through the existing event processor, and persists ordered public batches in `ai_message_parts`. The sidebar merges live sequence numbers and restores the same parts from history. Private reasoning and provider state stay outside the public timeline. The native adapter bounds turns and preserves the existing SDK orchestration. Tool claims are stored in `ai_agent_tool_journal` and encrypted results are replayed for matching calls. An interrupted claim remains uncertain and is not executed again automatically.

## Implemented behavior

* Live text, tool calls, results, clarifications and approvals appear in their recorded positions. Concurrent results use stable call IDs. Existing conversations without recorded parts retain their legacy rendering.
* Tool cards show bounded, redacted inputs and outputs, MCP identity, result status, durations, file links, and edit differences. The user can pause following by scrolling up or opening a disclosure and resume following explicitly.
* Mobile users can switch between full-width chat and preview while both remain mounted. The desktop split view is unchanged.
* GitHub imports stage a clone before promotion and preserve existing content on retry. Imported projects show loading during repair and continue through distinct repairable source or dependency failures, subject to the existing agent budget and request controls. Repeated, configuration and credential failures remain visible for manual action.
* Native turns have a step limit and safer session-loss handling. Orbin-registered tool calls have durable claims. The existing `run_supabase_migration` approval path records decisions, checks project membership and supports a continuation after an interrupted runner.
* MCP requests validate and pin public DNS addresses, reject redirects and bound request time. OAuth requests use the same boundary. The installed NotebookLM connector retains a narrowly scoped local image path. Other image requests use the public-address boundary.

## Verification results

| Area | Result |
| --- | --- |
| Agent regression runner | `corepack pnpm --filter @orbin/api test:agent` passed 127 tests with 4 opt-in tests skipped. Includes ordering, duplicates, redaction, cancellation, approval scope, journal replay, MCP transport and skill discovery. |
| Database isolation | Disposable PostgreSQL-compatible PGlite tests passed with pgcrypto, RLS, cross-user denial and duplicate claim checks. Separate approval service instances exercised encrypted decisions, concurrent execution, expiration, uncertain outcomes and one-time continuation claims. This simulates a service restart. |
| Sidebar Chromium | The built editor and shared component passed browser tests with synthetic API and SSE responses. Live ordering, keyboard disclosure, scroll-follow controls, history reload, mobile switching, three distinct import repairs and cancellation are checked. The first cancellation check exposed a missing visible stopped state, which was fixed and retested. |
| Framework starters | The opt-in install, serve and build test passed for Vite React, Vite JavaScript, Next.js, TanStack Start and static HTML. TypeScript is exercised by the React and Next starters. TanStack Router is exercised through Start and routing tests, with no standalone Router project run. |
| Next preview Chromium | Both opt-in tests passed. They exercised source changes, desktop and mobile navigation, route deletion and native build-based preview reload. The first run failed during Windows Chrome cleanup, which was corrected before the successful rerun. |
| Build checks | Web typecheck, lint and production build passed. API typecheck and production build passed. The API package has no lint script. |
| MCP security | Private and reserved addresses, mixed DNS answers, URL credentials, scoped local images and cross-user answers passed regression tests. A credential-free HTTPS smoke request to `example.com` returned 200. No authenticated external MCP server was exercised. |
| Provider and model | **BLOCKED**. No isolated provider credential or configured model was available for a real authenticated editing turn. Text generation, multi-step tool continuation, cancellation and model-specific metadata need live verification. |
| OpenCode | **IMPLEMENTED — NOT TESTED LIVE**. The server adapter passes local protocol fixtures. The runtime remains unavailable for selection until an isolated real task passes. |
| OpenHands | **IMPLEMENTED — NOT TESTED LIVE**. The Agent Server adapter passes local protocol fixtures. The runtime remains unavailable for selection until an isolated real task passes. Ephemeral token streaming and reconnect behavior need live verification. |
| Vercel | **BLOCKED**. No preview URL or deployment SHA exists. The connected accounts did not identify an Orbin project, and the intended account and isolated database, runtime and provider credentials were not established. No deployment or production promotion was performed. |

The browser screenshots use synthetic data and do not prove a live model or MCP task. [Desktop sidebar](evidence/agent-sidebar-desktop.png) · [Mobile chat](evidence/agent-sidebar-mobile.png) · [Mobile preview](evidence/agent-preview-mobile.png)

## Issues and corrections

| ID | Scenario and root cause | Correction and evidence |
| --- | --- | --- |
| AE-01 | Live chat separated text from tools and matched some results by name. | Public sequence parts and call IDs now drive both the live sidebar and history. Chromium and timeline tests passed. Commits `4d1e210`, `c533986`, `3f175ad`. |
| AE-02 | An import could collide with an existing project directory or let scaffolding replace imported content. Automatic repair also stopped after two distinct failures, and cancellation did not clearly stop the repair loop. | Clone into staging, promote atomically, preserve existing repositories and retry distinct repairable errors until ready or cancelled. Repeated failures stop for manual action. Import, recovery and browser tests cover the flow. Commits `762cfef`, `c533986`, `d3fa375`. |
| AE-03 | Repeated tool calls after interruption could repeat an external effect. | Durable claims protect Orbin-registered calls and block uncertain outcomes. PostgreSQL-compatible journal and retry tests passed. SDK-owned built-ins remain outside this boundary. Commit `ed1071f`. |
| AE-04 | Clarification requests were scoped only to a project, allowing another collaborator to answer a pending request. | Bind emitters, deduplication, answers and cancellation to the requesting user and project. Scope and redaction tests passed. Commit `5498b8d`. |
| AE-05 | Private IPv4 comparisons and MCP redirects left outbound requests insufficiently protected. | Reject special addresses, validate all DNS answers, pin the socket and reject redirects. Local image access is limited to the installed NotebookLM connector and exact job path. Address, redirect and public HTTPS smoke checks passed. Commit `016a013`. |
| AE-06 | Windows Chrome crash-handler files locked the Next test fixture during cleanup. | Keep browser profiles outside source fixtures and terminate only the test process trees. Both Next browser tests passed after the fix. Commit `f1df0d5`. |
| AE-07 | Approval recovery lacked an isolated database regression test in the standard suite. | Exercise encrypted approvals across service instances, including competing executions, denial, expiry, uncertain outcomes and one-time continuation claims. The PGlite test passed. Commit `ab2cdbc`. |

## Remaining gates

1. Provision an isolated Vercel preview project, development database and persistent workspace service. Set preview-scoped credentials and encryption keys. Vercel functions alone do not provide persistent disks or unrestricted background processes.
2. Run a real authenticated agent request that creates a page, links the navigation, builds, navigates on desktop and mobile, refreshes and checks saved chat. Verify the configured model with multiple tool calls and MCP continuation.
3. Exercise approval, denial, expiration and API restart against a real provider. General pause and approval coverage, durable event cursors across process restarts, SDK-owned side effects and provider-specific continuation metadata need further work or verification.
4. Provision separately isolated OpenCode and OpenHands servers with scoped authentication, restricted workspaces and budget limits. Verify tool execution, permission decisions, cancellation, history and resume before enabling either runtime.
5. Verify live MCP authentication, reconnection, resources, workspace isolation and the full skill and tool policy inventory. Per-tool timeout and cancellation coverage is incomplete.
6. Record the Vercel URL, exact commit and browser evidence. The milestone stays in progress until the live gates pass.

## Rollback

Keep the feature branch unmerged until the gates pass. Revert the feature commits in reverse order to undo the code. The remote runtimes are disabled by the verified-revision registry. Preserve additive database tables and journal records during rollback. Review any schema removal separately after confirming no active writers or outstanding approvals. No production rollback is required for this work.

## Reproduction

Run `corepack pnpm --filter @orbin/api test:agent`, `corepack pnpm --filter @orbin/api type-check`, `corepack pnpm --filter @orbin/api build`, and `corepack pnpm --filter @orbin/web type-check`, `lint` and `build` from the repository root. The agent runner skips external database and browser checks unless their test environment is provided.

For the editor browser check, set `ORBIN_CHROMIUM` to a local Chromium executable and `ORBIN_EDITOR_SMOKE=1`, build the web app, then run `node --test src/ai/runtime/__tests__/editor-sidebar.browser.test.mjs` from `services/api`. Set `ORBIN_TEST_STARTERS=1` for the network-dependent framework starter test. The Next preview integration test additionally requires `ORBIN_NEXT_SMOKE_MODULES` pointing to isolated test dependencies. Use development-only credentials and storage for any live checks.
## Commit index

- `d3fa3750fea6d7e436702f2e93b6e5a4afd48218` Continue distinct import repairs and honor cancellation
- `f6132a8a57e7a5dc2f377ca1b4e9eec15be3c3cc` Exercise approval wait and decision across services
- `ab2cdbc92d615ad8ad4b060c50581f3caf979666` Verify approval recovery across isolated service instances
- `f1df0d526e6e2ae008dc6144a43c59aa02abe868` Isolate Chromium profiles in Next preview tests
- `016a0132f57aed6a42054e3b738156224ee0fb5d` Pin MCP network requests and restrict local image access
- `3f175add53f772d71f0203a1d195bbd0b5575816` Verify chat in Chromium and add agent regression runner
- `5498b8dcf20a542f9f13b17ad07000afbe5b847c` Scope user decisions and redact sensitive tool details
- `c5339869bf8728304fe05d72257cdb0d3abfbc11` Integrate ordered sidebar and bounded import preview recovery
- `8218fb7a93486740fe22d8d1700dd059985fb817` Add gated OpenCode and OpenHands server protocol adapters
- `ed1071f226f0656f04d4d622b4f6016559e36af3` Bound native agent turns and journal authorized tool execution
- `5870173cc4c49ce1605c47c95b8d3b14b9077667` Correct postgres transaction tag typing
- `762cfefc4587b2d8db3c8c0b1ada0ee2e15db8ec` Stage GitHub imports safely and preserve imported sources
- `4d1e210cc7ad4bbff398a33edd7b6bcbfb9c5175` Stream and replay ordered agent chat parts
- `19c489001b8b42f93feea1ee343083c83a9916a8` Document agent experience audit and release gates

The documentation commit follows these code commits.

## Exact changed files

- `apps/web/src/app/editor/[projectId]/page.tsx`
- `apps/web/src/modules/dashboard/components/import-github-project-dialog.tsx`
- `apps/web/src/modules/editor/__tests__/import-preview-recovery.test.ts`
- `apps/web/src/modules/editor/chat/agent-timeline.tsx`
- `apps/web/src/modules/editor/chat/chat-message.tsx`
- `apps/web/src/modules/editor/chat/chat-panel.tsx`
- `apps/web/src/modules/editor/hooks/use-chat-lifecycle.ts`
- `apps/web/src/modules/editor/hooks/use-chat-sse.ts`
- `apps/web/src/modules/editor/hooks/use-chat.ts`
- `apps/web/src/modules/editor/import-preview-recovery.ts`
- `apps/web/src/modules/editor/runtime-render/sandbox/runtime-sandbox.ts`
- `apps/web/src/modules/settings/components/project-settings-seo.tsx`
- `docs/evidence/agent-preview-mobile.png`
- `docs/evidence/agent-sidebar-desktop.png`
- `docs/evidence/agent-sidebar-mobile.png`
- `docs/orbin-agent-experience-audit.md`
- `docs/orbin-agent-experience-evidence.md`
- `docs/orbin-agent-tool-inventory.md`
- `packages/shared/src/agent-timeline-projection.test.mjs`
- `packages/shared/src/agent-timeline-projection.ts`
- `packages/shared/src/types/agent-timeline.ts`
- `services/api/package.json`
- `services/api/scripts/test-agent-experience.mjs`
- `services/api/src/ai/providers/copilot-engine.ts`
- `services/api/src/ai/runtime/__tests__/agent-timeline.browser.test.mjs`
- `services/api/src/ai/runtime/__tests__/editor-sidebar.browser.test.mjs`
- `services/api/src/ai/runtime/__tests__/native-orbin-runtime.test.ts`
- `services/api/src/ai/runtime/__tests__/remote-runtime.test.ts`
- `services/api/src/ai/runtime/agent-runtime.ts`
- `services/api/src/ai/runtime/native-events.ts`
- `services/api/src/ai/runtime/native-orbin-runtime.ts`
- `services/api/src/ai/runtime/opencode-runtime.ts`
- `services/api/src/ai/runtime/openhands-runtime.ts`
- `services/api/src/ai/runtime/remote-runtime-registry.ts`
- `services/api/src/ai/runtime/scoped-remote-runtime.ts`
- `services/api/src/ai/sse-mapper.ts`
- `services/api/src/ai/tool-display.ts`
- `services/api/src/db/migrations/108_chat_stream_message.sql`
- `services/api/src/db/migrations/109_agent_tool_journal.sql`
- `services/api/src/deploy/__tests__/tanstack-node-server-entry.test.ts`
- `services/api/src/github/__tests__/import-errors.test.ts`
- `services/api/src/github/__tests__/import-staging.test.ts`
- `services/api/src/github/git-ops.ts`
- `services/api/src/github/import-errors.ts`
- `services/api/src/github/import-staging.ts`
- `services/api/src/github/sync-pull.ts`
- `services/api/src/mcp/__tests__/ssrf-guard.test.ts`
- `services/api/src/mcp/builtin-connectors.ts`
- `services/api/src/mcp/infographic-persist.ts`
- `services/api/src/mcp/oauth.ts`
- `services/api/src/mcp/public-http.ts`
- `services/api/src/mcp/ssrf-guard.ts`
- `services/api/src/mcp/tool-bridge.ts`
- `services/api/src/mcp/transport-http.ts`
- `services/api/src/projects/__tests__/next-preview.integration.test.ts`
- `services/api/src/projects/file-manager.ts`
- `services/api/src/routes/admin-library.ts`
- `services/api/src/routes/chat/__tests__/agent-approvals-restart.integration.test.ts`
- `services/api/src/routes/chat/__tests__/agent-tool-journal.integration.test.ts`
- `services/api/src/routes/chat/__tests__/execution-journal.test.ts`
- `services/api/src/routes/chat/__tests__/session-retry.test.ts`
- `services/api/src/routes/chat/__tests__/timeline-live.test.mjs`
- `services/api/src/routes/chat/__tests__/tool-correlation.test.ts`
- `services/api/src/routes/chat/__tests__/tool-display.test.ts`
- `services/api/src/routes/chat/__tests__/user-input-registry.test.ts`
- `services/api/src/routes/chat/__tests__/visible-stream.test.ts`
- `services/api/src/routes/chat/agent-approvals.ts`
- `services/api/src/routes/chat/agent-tool-journal-store.ts`
- `services/api/src/routes/chat/agent-tool-journal.ts`
- `services/api/src/routes/chat/event-processor.ts`
- `services/api/src/routes/chat/execution-journal.ts`
- `services/api/src/routes/chat/fix-error.ts`
- `services/api/src/routes/chat/mcp-call.ts`
- `services/api/src/routes/chat/misc-routes.ts`
- `services/api/src/routes/chat/send-handler.ts`
- `services/api/src/routes/chat/session-manager.ts`
- `services/api/src/routes/chat/session-retry.ts`
- `services/api/src/routes/chat/stream-recovery.supabase-gate.test.ts`
- `services/api/src/routes/chat/stream-recovery.ts`
- `services/api/src/routes/chat/timeline-parts.ts`
- `services/api/src/routes/chat/tool-event-bookkeeping.ts`
- `services/api/src/routes/chat/types.ts`
- `services/api/src/routes/chat/user-input-registry.ts`
- `services/api/src/routes/github/project-routes.ts`
