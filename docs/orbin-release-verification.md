# Orbin agent release verification

## Editor and preview release

The production application runs the verified images from `e95ddf6d7d602c1ab210b0336ac4dc1d5f7ee56f`. The [Compose release checks](https://github.com/Rilan-Dev/Doable/actions/runs/52392792639) passed on a clean build. The preview gateway configuration correction is recorded in `ecd01ac` and was applied to the isolated preview stack.

- The editor streams ordered text and tool activity, restores the saved timeline, and supports mobile viewing and cancellation. Chromium exercised these paths against the built editor with a controlled API stream.
- New and imported projects retain a loading state until the preview renders. Source-related failures can trigger up to six distinct repair attempts. Repeated errors, configuration failures and network noise stop automatic repair.
- Production passed public health checks, authenticated creation and rendering of a disposable project, desktop and mobile preview navigation, and reload. The production database was backed up and a restored copy passed migration before promotion. Existing persistent volumes were retained.
- The [Vercel preview](https://orbin-agent-preview-ostechnologies.vercel.app) passed authenticated new-project rendering, mobile and reload checks against the separate persistent preview backend. The previous preview database and workspace state were backed up. SDK session files were copied and checked against their original checksums.
- A live model request reached the configured provider and was rejected with `api_key_spend_limit_exceeded`. Live AI editing on this release remains unverified until the key's spend limit is raised or a funded key is configured. No additional paid retries were made.
- The preview tunnel is currently running as a background process. Its persistent user-service setup did not complete, so restart after a host reboot remains unverified.

The sections below describe earlier releases and their historical verification results.

## Scope

The native Orbin runtime is the production runtime. The OpenCode and OpenHands adapters remain unavailable for customer selection until a trusted service can provision isolated workspaces and credentials per tenant and project. A selector alone cannot provide that isolation. No Dynamic Streaming UI Engine or Babel code from DUR is included.

The release follows the earlier production deployment at `d56d7406786698074fbf9ffedc4b746a3033fa90`. The current code changes are in `78324de08a1da79981c53834395ca4e0c920623f`. The [earlier evidence](orbin-agent-experience-evidence.md) records the source mapping, initial audit, full file list and historical test results.

## Changes and evidence

| Issue | Correction | Verification |
| --- | --- | --- |
| AR-01 | OpenCode resolves an omitted model variant as `default`. Normalize the comparison. | Real isolated OpenCode session and scoped read approval passed. |
| AR-02 | A fresh adapter lost its position if a tool finished while approval was paused. Save a scope-bound checkpoint containing event keys and text hashes. | A real OpenCode tool result and subsequent model text were delivered after constructing a new adapter. Both protocol fixtures test restart and scope denial. |
| AR-03 | OpenHands rejects event search pages above 100 entries. | The adapter uses the server limit. The protocol fixture enforces it. |
| AR-04 | MCP transport diagnostics included headers, arguments, results and subprocess stderr. | Remove payload logging, constrain legacy SSE endpoints to the same origin, and retain only bounded HTTPS login links on 401. Transport tests cover credentials and cross-origin endpoints. |
| AR-05 | A lost MCP response could cause a side-effecting call to be sent again. | Connection recovery is allowed before dispatch. A failed dispatched call returns an uncertain outcome and is never automatically replayed. Regression tests cover 401 and 404. |
| AR-06 | Trace events could broadcast or persist private provider state and credential-bearing values. | Redact at trace ingestion, suppress reasoning payloads and remove tool payloads from console logs. Trace redaction tests cover nested values and private blocks. |

The authenticated native agent was exercised with `gpt-6-luna` using a disposable workspace. The test approved one exact shell command, continued the model turn, created a Help page and linked the navbar. Chromium verified desktop and mobile navigation and reload. A separate authenticated editor check verified ordered tool results followed by text, restored chat and mobile layout.

An authenticated native agent also discovered the public [DeepWiki MCP](https://docs.devin.ai/work-with-devin/deepwiki-mcp) connector, called its read-only documentation tool for a public repository, continued with the model and restored the ordered result. No connector credential or private repository content was sent. Authenticated external OAuth MCP remains unverified.

## Test and deployment commands

Run `corepack pnpm --filter @orbin/api test:agent`, `type-check` and `build` from the repository root. The standard agent runner skips four opt-in checks unless their environments are supplied. The browser, framework starter, and restored-database checks were run separately during the earlier release.

The opt-in scripts `deployment/docker/verify-agent-release.mjs`, `verify-editor-release.mjs` and `verify-mcp-release.mjs` create uniquely named disposable users, workspaces and projects and remove them after testing. They require the API container, a configured provider, and a working preview. The MCP check contacts a public documentation service. The browser checks require Chromium. Set the opt-in environment variable specified at the top of each script.

The release pipeline records exact source and image identifiers, a database backup and SDK state in the server release backup directory. It checks a restored database before promotion, drains active streams, starts the candidate services and runs authenticated smoke checks. Rollback restores the previous images and keeps additive database migrations. Review the server's release-specific deployment script before running it.

## Release boundaries

The isolated remote adapters require a trusted provisioning and workspace synchronization service before production use. Their server contracts and real execution probes are recorded separately from native production readiness. A Vercel preview has not been provisioned. The connected Vercel accounts did not identify a clear Orbin owner or an isolated database and persistent workspace service. No production database credentials are shared with a preview.

The previous full Compose build encountered host storage stalls. The guarded deployment reused verified dependency layers. A clean full Compose build must be verified separately on a healthy host.
