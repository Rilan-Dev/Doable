-- Only the current stream owner may resume or cancel a turn. A heartbeat
-- allows a crashed process's slot to be reclaimed without replacing live work.
ALTER TABLE ai_active_streams
  ADD COLUMN IF NOT EXISTS user_id text,
  ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz;
UPDATE ai_active_streams SET heartbeat_at = started_at WHERE heartbeat_at IS NULL;
ALTER TABLE ai_active_streams
  ALTER COLUMN heartbeat_at SET DEFAULT now(),
  ALTER COLUMN heartbeat_at SET NOT NULL;
