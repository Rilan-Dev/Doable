-- Provider bindings are hashes only. SDK session state remains in the SDK's
-- session store and is resumed only with the same provider and configuration.
ALTER TABLE ai_sessions
  ADD COLUMN IF NOT EXISTS provider_fingerprint text,
  ADD COLUMN IF NOT EXISTS configuration_fingerprint text;

ALTER TABLE ai_messages
  ADD COLUMN IF NOT EXISTS agent_status text,
  ADD COLUMN IF NOT EXISTS timeline_complete boolean NOT NULL DEFAULT false;

-- Each row contains an ordered batch of public chat parts. Use the same
-- encryption convention as ai_messages, including the exclusive column check.
CREATE TABLE IF NOT EXISTS ai_message_parts (
  message_id uuid NOT NULL REFERENCES ai_messages(id) ON DELETE CASCADE,
  first_seq bigint NOT NULL,
  last_seq bigint NOT NULL CHECK (last_seq >= first_seq),
  content text,
  encrypted_content text,
  PRIMARY KEY (message_id, first_seq),
  CHECK ((content IS NOT NULL) <> (encrypted_content IS NOT NULL))
);

ALTER TABLE ai_message_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_message_parts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_message_parts_owner ON ai_message_parts;
CREATE POLICY ai_message_parts_owner ON ai_message_parts
  USING (
    doable_current_user_id() IS NULL OR EXISTS (
      SELECT 1 FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id
      WHERE m.id = ai_message_parts.message_id
        AND s.user_id = doable_current_user_id()::text
    )
  )
  WITH CHECK (
    doable_current_user_id() IS NULL OR EXISTS (
      SELECT 1 FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id
      WHERE m.id = ai_message_parts.message_id
        AND s.user_id = doable_current_user_id()::text
    )
  );
