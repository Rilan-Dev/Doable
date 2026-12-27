-- Associate the active transport with the durable assistant message. The
-- transport ID remains separate from the history ID for existing clients.
ALTER TABLE ai_active_streams
  ADD COLUMN IF NOT EXISTS assistant_message_id uuid REFERENCES ai_messages(id) ON DELETE SET NULL;
