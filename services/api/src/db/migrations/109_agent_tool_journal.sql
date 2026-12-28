-- A tool call is claimed before execution. An interrupted claim is never
-- automatically retried because the external effect may already have occurred.
CREATE TABLE IF NOT EXISTS ai_agent_tool_journal (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sdk_session_id text NOT NULL,
  tool_call_id text NOT NULL,
  tool_name text NOT NULL,
  arguments_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('running','completed','uncertain')),
  result_encrypted bytea,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (project_id, user_id, sdk_session_id, tool_call_id),
  CHECK (status <> 'completed' OR result_encrypted IS NOT NULL)
);
ALTER TABLE ai_agent_tool_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agent_tool_journal FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_agent_tool_journal_owner ON ai_agent_tool_journal;
CREATE POLICY ai_agent_tool_journal_owner ON ai_agent_tool_journal
  USING (doable_current_user_id() IS NULL OR user_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR user_id = doable_current_user_id());
