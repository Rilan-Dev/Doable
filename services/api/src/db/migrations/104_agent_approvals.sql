-- A decision and its execution are separate durable states. An expired
-- execution lease is never retried automatically because its effect is unknown.
CREATE TABLE IF NOT EXISTS ai_agent_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id uuid REFERENCES ai_messages(id) ON DELETE SET NULL,
  sdk_session_id text NOT NULL,
  tool_call_id text NOT NULL,
  tool_name text NOT NULL,
  runner_instance text NOT NULL,
  runner_lease_until timestamptz NOT NULL,
  payload_hash text NOT NULL,
  content text,
  encrypted_content text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending','approved','denied','executing','completed','failed','uncertain','expired')),
  expires_at timestamptz NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  decided_at timestamptz,
  delivered_at timestamptz,
  continuation_claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id, sdk_session_id, tool_call_id),
  CHECK ((content IS NOT NULL) <> (encrypted_content IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ai_agent_approvals_message ON ai_agent_approvals(message_id);
ALTER TABLE ai_agent_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agent_approvals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_agent_approvals_owner ON ai_agent_approvals;
CREATE POLICY ai_agent_approvals_owner ON ai_agent_approvals
  USING (doable_current_user_id() IS NULL OR user_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR user_id = doable_current_user_id());
