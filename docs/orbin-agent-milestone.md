# Agent reliability and DUR migration

## Scope

The DUR comparison uses the server snapshot `9cc32d20bf08f926c643f1ee9e90b1d3e478cc17` and the earlier [capability audit](orbin-dur-migration-audit.md). The Next preview incident is documented in [the incident report](incidents/next-preview-stream-corruption.md). This document distinguishes implemented API behavior from remaining product parity.

## Agent execution

- Agent messages retain ordered public text, tool calls, results, and approval events. Internal reasoning and arbitrary tool arguments are excluded from the timeline.
- SDK session reuse is bound to the provider, credentials, model and session configuration. Legacy or changed bindings start a new SDK session.
- A durable approval records the decision separately from execution. The Supabase migration tool is gated. An execution claim prevents duplicate calls. Expired execution leases become uncertain and require review.
- Stream ownership and heartbeat protect cancellation and recovery. Turn statuses cover completion, approval, cancellation, timeout, blocking and failure.

Approval coverage currently applies to the Supabase migration tool. Other integrations and the separate user-input registry still require a durable policy and recovery design. Provider continuation relies on the SDK's stored session state. An interrupted external action with an expired execution lease becomes uncertain and is never automatically repeated.

The Compose API image sets `COPILOT_HOME` and mounts a node-owned `copilot_session_state` volume at its `session-state` directory. This retains the SDK's continuation data across API container replacement. The volume contains sensitive conversation data and must be access-controlled and backed up. See [GitHub's session persistence guidance](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/session-persistence).

Existing installations without this volume must first back up the current API container's `/home/node/.copilot/session-state` and restore it into the new volume with ownership `1000:1000` and restricted permissions. Quiesce active agent turns during the copy. Without the copy, existing SDK sessions cannot resume and Orbin starts a new session. The production bind-mounted deployment has not been migrated to this volume.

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

GitHub Actions [run 12](https://github.com/Rilan-Dev/Doable/actions/runs/52117421636) at `bd1e17f` passed the clean Compose build, fresh database migrations, API, web and WebSocket health checks, and static release snapshot tests on an isolated runner. That commit changes only the verification workflow after the application code at `ec739f3`. Static snapshot rollback is covered by tests. Production Compose recreation and rollback have not been verified.

GitHub Actions [run 13](https://github.com/Rilan-Dev/Doable/actions/runs/52119534942) at `0aaa7d8` also passed a real Compose web-image promotion and rollback on the isolated runner. The candidate uses the same application image with a distinct marker. The check verifies the image identity and HTTP health before promotion, after promotion and after rollback. It exercises container recreation and image selection. It does not simulate a database downgrade or a production rollback.

GitHub Actions [run 14](https://github.com/Rilan-Dev/Doable/actions/runs/52121423914) at `419c378` passed the clean build, web promotion and rollback, and Copilot continuation across API container recreation. A local test provider checked that the resumed request included the previous turn. The real provider's internal state format remains managed by the SDK.

GitHub Actions [run 15](https://github.com/Rilan-Dev/Doable/actions/runs/52122941118) at `80daa4a` passed those checks and the approval restart test. The test paused two approvals, recreated the API container, then checked approval, denial, authorization, a single simulated tool effect, and single-use continuation claims against a disposable database. It used a test tool and did not execute a customer database migration.

The production host experienced containerd shim and XFS I/O stalls during web-container replacement. A temporary web process inside the API container and a Caddy route restored service during the stall. Once Docker responded, the original `orbin-web` container started successfully with the `ec739f3` bind-mounted build. The recovery watchdog removed the Caddy override and exited. The temporary process and the unused recovery container were removed. The isolated QA database container is also absent. Public `/login` and `/api/health` returned HTTP 200 after the normal web service resumed.

Production still uses the existing image and bind mounts. A full production deployment from the newly built Compose images and a production rollback remain unverified. The clean isolated Compose run above verifies fresh image startup, and the static release tests verify snapshot rollback. Coordinate any shared Docker daemon maintenance with owners of the other workloads on the host.

Optional OpenHands integration remains deferred until the core gate passes.
