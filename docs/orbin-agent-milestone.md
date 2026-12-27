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

The agent code change is `5df9ad8`, with clean-build manifest correction `e30e306` and UI and preview corrections `ec739f3`. The earlier `ba0f592` commit contains the incident report. The API source and web build were updated through the existing bind-mounted runtime, with a verified database backup and additive migrations 103–106.

An authenticated disposable Next.js project completed the Menu Screen Helper request with `gpt-6-luna` and medium reasoning. The saved history contained 309 ordered parts. Independent Chromium checks confirmed desktop and mobile navigation and direct route reload. A separate disposable Next.js fixture confirmed navigation in the editor's embedded preview at desktop and mobile sizes and editor reload. Both projects, their QA workspaces and their QA accounts were removed. The first combined embedded-preview harness timed out, so the separate checks provide the evidence for those steps.

The preview verifier now waits for a stable build version before opening Chromium. The dashboard library provides component, collection, gallery, graph and embed controls. HTML embed framing uses an explicit CSP policy. These changes have targeted tests, including a PostgreSQL ownership and embed test.

The dashboard controls also passed a Chromium interaction and reload test against the deployed UI with API responses simulated in the browser. Separate PostgreSQL integration tests cover ownership and embeds. An authenticated live library UI test was interrupted by the registration rate limit. No production customer data was modified for these checks.

### Build and deployment evidence

GitHub Actions [run 12](https://github.com/Rilan-Dev/Doable/actions/runs/52117421636) at `bd1e17f` passed the clean Compose build, fresh database migrations, API, web and WebSocket health checks, and static release snapshot tests on an isolated runner. The commit after `ec739f3` changes only the verification workflow. Static snapshot rollback is covered by tests. Production Compose recreation and rollback have not been verified.

The production host experienced containerd shim and XFS I/O stalls during web-container replacement. The normal web-container operation remains stuck. To restore service, the `ec739f3` web build runs temporarily inside the API container and Caddy routes `web` to that container. Public `/login` and `/api/health` returned HTTP 200 after recovery. A transient user service named `orbin-web-recovery-watch` maintains that route and restarts the temporary web process after an API restart. This recovery does not survive a host reboot or API container recreation. The isolated QA database container also has a stale Docker operation pending cleanup.

After the host storage and container runtime are healthy, recreate the standard web service from the release images, verify its health and the public routes, and confirm the watchdog has removed the Caddy override. Then remove the stale QA container and verify the standard Compose deployment and rollback. Do not restart the shared Docker daemon without coordinating with owners of the other workloads on the host.

Optional OpenHands integration remains deferred until the core gate passes.
