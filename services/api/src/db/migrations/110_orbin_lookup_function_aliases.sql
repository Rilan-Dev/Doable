-- 110_orbin_lookup_function_aliases.sql
--
-- BUG (Add collaborator / Share dialog fail with 500):
--   The application queries call `orbin_lookup_user_by_email(text)` and
--   `orbin_lookup_users_by_ids(uuid[])` (packages/db/src/queries/users.ts,
--   share-tracking.ts, routes/projects/item-routes.ts), but migrations 084 and
--   100 only ever created the pre-rename names `doable_lookup_user_by_email`
--   and `doable_lookup_users_by_ids`. No migration renamed them, so on any
--   database migrated from this repository:
--     * POST /projects/:id/collaborators  -> "function orbin_lookup_user_by_email
--       does not exist" -> 500 (the invitee is never added)
--     * GET  /projects/:id/collaborators  -> "function orbin_lookup_users_by_ids
--       does not exist" -> 500 (Share dialog shows no collaborators)
--   Net effect: a project shared with another user never shows up for them.
--
-- FIX: define the orbin_* names the code calls, with the same SECURITY DEFINER
--   bodies as 084/100 (public-safe columns only, no-op unless a user is set via
--   doable_current_user_id()). The doable_* originals are kept for installs
--   that still reference them. Idempotent (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION orbin_lookup_user_by_email(target_email text)
RETURNS TABLE (
  id uuid,
  email text,
  display_name text,
  avatar_url text
) AS $$
  SELECT u.id, u.email, u.display_name, u.avatar_url
  FROM users u
  WHERE u.email = lower(target_email)
    AND doable_current_user_id() IS NOT NULL
  LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION orbin_lookup_users_by_ids(target_ids uuid[])
RETURNS TABLE (
  id uuid,
  email text,
  display_name text,
  avatar_url text
) AS $$
  SELECT u.id, u.email, u.display_name, u.avatar_url
  FROM users u
  WHERE u.id = ANY(target_ids)
    AND doable_current_user_id() IS NOT NULL
$$ LANGUAGE sql STABLE SECURITY DEFINER;

DO $idem$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION orbin_lookup_user_by_email(text) FROM PUBLIC';
EXCEPTION WHEN OTHERS THEN NULL;
END
$idem$;

DO $idem$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION orbin_lookup_users_by_ids(uuid[]) FROM PUBLIC';
EXCEPTION WHEN OTHERS THEN NULL;
END
$idem$;
