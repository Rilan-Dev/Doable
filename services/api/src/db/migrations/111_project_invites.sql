-- 111_project_invites.sql
--
-- Project invitations for people who do not have an Orbin account yet.
--
-- Before this, "Share Project" could only add collaborators who were already
-- registered (the API answered "User not found" for everyone else), so a
-- project could never be shared with a new teammate. Lovable-style sharing
-- invites by email: the invitee creates an account, accepts, and is added to
-- project_collaborators with the invited role.
--
-- Tokens are random, unique and expire; an invite can be accepted once, and
-- only by a user whose email matches the invited address.

CREATE TABLE IF NOT EXISTS project_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'editor'
    CHECK (role IN ('admin', 'editor', 'viewer')),
  token text NOT NULL UNIQUE,
  invited_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '14 days',
  accepted_at timestamptz,
  accepted_user_id uuid REFERENCES users(id) ON DELETE SET NULL
);

-- One pending invite per email per project.
CREATE UNIQUE INDEX IF NOT EXISTS project_invites_pending_unique
  ON project_invites (project_id, lower(email)) WHERE accepted_at IS NULL;
CREATE INDEX IF NOT EXISTS project_invites_project ON project_invites (project_id, created_at DESC);

COMMENT ON TABLE project_invites IS
  'Pending project sharing invitations. Accepting adds the user to project_collaborators.';

-- Runtime role grant (idempotent). Docker installs cover new tables through
-- ALTER DEFAULT PRIVILEGES; this re-asserts it for bare-metal databases where
-- that default was never configured, so the API role can use the table.
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'doable_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.project_invites TO doable_app;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END
$grant$;
