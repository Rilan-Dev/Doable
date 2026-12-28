/** Tools whose effects are already confined to the requested project edit or
 * whose handlers only present an existing Orbin interaction. Unknown tools,
 * including integration and MCP tools, require an explicit decision. */
const AUTOMATIC_TOOLS = new Set([
  "read_file", "list_files", "create_file", "edit_file", "verify_preview_navigation",
  "ask_clarification", "create_plan", "mark_step_complete", "mcp_discover_tools",
  "request_integration", "provision_supabase",
]);

export function requiresAgentApproval(name: string): boolean {
  return !AUTOMATIC_TOOLS.has(name);
}

// The SDK may advertise its own tools alongside Orbin's registered handlers.
// Keep read-only inspection available and route mutations through the handlers
// that enforce approval and journaling.
const SDK_READ_ONLY = new Set(["view", "grep", "glob", "ask_user", "report_intent"]);

export function isJournaledOrReadOnlyTool(name: string, registered: readonly { name: string }[]): boolean {
  return SDK_READ_ONLY.has(name) || registered.some(tool => tool.name === name);
}
