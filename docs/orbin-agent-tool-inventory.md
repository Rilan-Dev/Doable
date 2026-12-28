# Agent tool inventory

## Active native session tools

The server composes tools in `services/api/src/ai/providers/copilot-tool-loader.ts`. The active native schemas and handlers are in `services/api/src/ai/providers/copilot-tools.ts`, with the shell handler in `services/api/src/ai/tools/bash.ts`. The schema source is authoritative for types, defaults and validation. Fields below are the published parameter names. An asterisk denotes a required field.

| Tool | Parameters | Execution and policy |
| --- | --- | --- |
| `create_file` | `path*`, `content*` | Project-relative file write, framework configuration guard and syntax validation. The active handler can overwrite. |
| `edit_file` | `path*`, `old_string`, `new_string`, `replace_all`, `content` | Project-relative edits with exact replacement and syntax checks. Re-read before retrying. |
| `read_file` | `path*` | Reads from the project workspace. |
| `list_files` | `directory` | Lists project files. |
| `install_package` | `packages*`, `dev` | Uses the package policy and sandbox installer. Package scripts and network access require isolated execution. |
| `verify_preview_navigation` | `route*` | Checks the preview route through the project preview service. |
| `deploy_preview` | `message` | Requests the existing preview deployment workflow. |
| `ask_clarification` | `questions*` | Emits a structured clarification request. Question details are validated in the handler. |
| `create_plan` | `summary*`, `complexity*`, `steps*` | Creates a structured plan for the user. |
| `provision_supabase` | `name` | Requests provisioning through the existing UI workflow. |
| `run_supabase_migration` | `sql*` | Available when the workspace has Supabase. The durable approval wrapper rechecks project membership before execution. |
| `request_integration` | `integrationId*`, `reason*` | Requests connection of an integration through the UI. |
| `mark_step_complete` | `stepId*`, `planId*` | Reports the supplied plan step as complete. |
| `bash` | `command*` | Overrides the SDK shell and calls the configured sandbox backend. Output is bounded. |
| `mcp_discover_tools` | `query*`, `connector` | Available for deferred MCP catalogs. Returns schemas for matching tools. |

## Dynamic tools and compatibility

Native integration actions are generated from `services/api/src/integrations/registry/` by `integrations/tool-bridge.ts`. The registry supplies the action schemas and the bridge resolves workspace connections. MCP schemas and names come from each connected server through `mcp/discovery.ts` and `mcp/tool-bridge.ts`. Connection state and the effective workspace environment determine the actual set. A static list cannot enumerate tenant-specific MCP tools or their credentials.

The older `services/api/src/ai/tools/index.ts` registry also defines `delete_file`, `run_build`, `search_files`, `install_package`, `ask_clarification`, `create_plan`, `mark_step_complete`, `create_file`, `edit_file`, `read_file` and `list_files`. These definitions are distinct from the active SDK tool list. Search, patching and other SDK-provided tools depend on the installed SDK and its permission policy. Confirm the actual advertised catalog during provider verification.

## Execution boundaries

* Native tool wrappers receive the authenticated server-side project and user context. The frontend displays public, bounded tool data and cannot invoke a privileged handler directly.
* `routes/chat/agent-tool-journal.ts` journals tools registered by Orbin. `execution-journal.ts` blocks replay of uncertain calls. SDK-owned built-ins and effects outside the wrapper are outside that guarantee.
* `routes/chat/agent-approvals.ts` durably gates `run_supabase_migration`. Other tools retain their existing mode, sandbox, integration and permission controls. General approval coverage, per-tool cancellation and uniform timeouts remain incomplete.
* MCP discovery, credentials and calls stay on the server. `mcp/ssrf-guard.ts`, the transport and connector authorization govern network access. The bridge scopes blocking questions to the requesting user and project. Live server authentication, reconnect and resource access still need isolated integration tests.
* Project instructions and skill loading remain in the existing `ai/skills/` and prompt pipeline. A complete per-tool policy audit, including SDK-owned subagents, background jobs, web search and artifacts, remains open.
