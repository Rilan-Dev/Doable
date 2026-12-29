-- 113_project_sharing.sql
--
-- Lovable-style sharing controls per project:
--   * share_password_hash — when set, "anyone with the link can join" requires
--     the share password first (scrypt hash; NULL = no password).
--   * remix_enabled       — lets anyone signed in who has the link make their
--     own copy of the project, without being a collaborator ("public remixing",
--     off by default).

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS share_password_hash text,
  ADD COLUMN IF NOT EXISTS remix_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN projects.share_password_hash IS
  'scrypt hash of the share-link password. NULL means link sharing needs no password.';
COMMENT ON COLUMN projects.remix_enabled IS
  'True when anyone with the link may remix (copy) this project into their own workspace.';
