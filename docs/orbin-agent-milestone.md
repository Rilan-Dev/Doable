# Agent reliability and DUR migration

## Scope

The DUR comparison uses the server snapshot `9cc32d20bf08f926c643f1ee9e90b1d3e478cc17` and the earlier [capability audit](orbin-dur-migration-audit.md). The Next preview incident is documented in [the incident report](incidents/next-preview-stream-corruption.md). This document distinguishes implemented API behavior from remaining product parity.

## Agent execution

- Agent messages retain ordered public text, tool calls, results, and approval events. Internal reasoning and arbitrary tool arguments are excluded from the timeline.
- SDK session reuse is bound to the provider, credentials, model and session configuration. Legacy or changed bindings start a new SDK session.
- A durable approval records the decision separately from execution. The Supabase migration tool is gated. An execution claim prevents duplicate calls. Expired execution leases become uncertain and require review.
- Stream ownership and heartbeat protect cancellation and recovery. Turn statuses cover completion, approval, cancellation, timeout, blocking and failure.

Approval coverage currently applies to the Supabase migration tool. Other integrations and the separate user-input registry still require a durable policy and recovery design. Provider continuation relies on the SDK's stored session state. An interrupted external action with an expired execution lease becomes uncertain and is never automatically repeated.

## Business workflows

| DUR workflow | Orbin implementation | Remaining work |
| --- | --- | --- |
| Components | Authenticated component CRUD, public visibility, source, props, tags, forks and optional project links | Existing DUR records are not imported. Component discussions, ratings and export formats need comparison. |
| Versions | Immutable component snapshots, owner-only version listing and restore into a new version | Bulk import and history migration remain open. |
| Collections | Owner-managed collections and items, public collection viewing, visibility filtering, and dashboard controls | Item ordering controls remain open. |
| Component graph | Owner/public nodes and dependency edges from PostgreSQL, limited to 1,000 nodes | Large graph pagination and the DUR Neo4j contract need further work. |
| Gallery | Public search of published component metadata and dashboard browsing | Ratings and sorting remain open. |
| Embeds | Owner-managed HTML embeds with origin restrictions, optional key, sandboxed responses, revocation and dashboard controls | TSX rendering and full DUR prop handling remain open. |
| Sharing | Existing workspace roles and project collaborators remain in use. Deployment access checks now require a project role. | Cross-workspace sharing and full DUR sharing UX require further verification. |
| Releases | Deployment reservation is serialized, static cloud releases are staged, and new static releases retain a validated artifact for rollback | Historical releases, path-hosted releases and process/SSR rollback are unsupported. Release validation and recovery for process runtimes remain open. |

Component library routes are mounted under the API as `/components`, `/collections`, `/graph`, `/gallery`, `/embeds` and `/embed/:slug`. HTML embeds run in a CSP sandbox. A key-protected embed requires the `X-Embed-Key` header. Origin restrictions do not replace authentication.

## Release verification

The release gate is user request, agent execution, file changes, build, rendered preview, navigation, saved chat and reload. Record the code commit, test results and deployed revision separately from documentation commits. A browser smoke test of an isolated fixture cannot establish the live provider's behavior.

The code change is `5df9ad8`, with clean-build manifest correction `e30e306`. The earlier `ba0f592` commit contains the incident report. The deployed API and web runtime were updated from `e30e306` using the existing bind-mounted runtime, with a verified database backup and additive migrations 103–106. API and web health checks passed. A fresh full Compose image deployment is a separate verification step.

An authenticated disposable Next.js project completed the Menu Screen Helper request with `gpt-6-luna` and medium reasoning. The saved history contained 309 ordered parts. Independent Chromium checks confirmed desktop and mobile navigation and direct route reload. A separate disposable Next.js fixture confirmed navigation in the editor's embedded preview at desktop and mobile sizes and editor reload. Both projects, their QA workspaces and their QA accounts were removed. The first combined embedded-preview harness timed out, so the separate checks provide the evidence for those steps.

The preview verifier now waits for a stable build version before opening Chromium. The dashboard library provides component, collection, gallery, graph and embed controls. HTML embed framing uses an explicit CSP policy. These changes have targeted tests, including a PostgreSQL ownership and embed test.

Optional OpenHands integration remains deferred until the core gate passes.
