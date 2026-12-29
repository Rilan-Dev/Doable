-- Allow "visual-edit" as an AI session mode.
--
-- The chat send handler and system prompts already treat visual-edit as a
-- first-class mode (element selection → targeted edit), but the enum never
-- gained the value, so the ai_sessions INSERT failed with
-- "invalid input value for enum ai_session_mode" and the edit was reported as
-- a Copilot SDK error. ADD VALUE IF NOT EXISTS is idempotent; the value is not
-- used inside this transaction.
ALTER TYPE ai_session_mode ADD VALUE IF NOT EXISTS 'visual-edit';
