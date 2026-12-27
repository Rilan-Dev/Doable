-- Business features for the component library. No browser compiler is installed.
ALTER TABLE library_components ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '';
ALTER TABLE library_components ADD COLUMN IF NOT EXISTS featured boolean NOT NULL DEFAULT false;
ALTER TABLE library_components ADD COLUMN IF NOT EXISTS view_count bigint NOT NULL DEFAULT 0;
ALTER TABLE library_embeds ADD COLUMN IF NOT EXISTS bundle_js text;
ALTER TABLE library_embeds ADD COLUMN IF NOT EXISTS bundle_version integer;

CREATE TABLE IF NOT EXISTS library_ratings (
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (component_id, user_id)
);
CREATE TABLE IF NOT EXISTS library_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES library_comments(id) ON DELETE CASCADE,
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS library_comments_component ON library_comments(component_id, created_at);
CREATE TABLE IF NOT EXISTS library_views (
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_on date NOT NULL DEFAULT CURRENT_DATE, PRIMARY KEY (component_id, user_id, viewed_on)
);
CREATE TABLE IF NOT EXISTS library_comment_likes (
  comment_id uuid NOT NULL REFERENCES library_comments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (comment_id, user_id)
);
CREATE TABLE IF NOT EXISTS library_design_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES library_design_comments(id) ON DELETE CASCADE,
  x double precision NOT NULL CHECK (x BETWEEN 0 AND 1),
  y double precision NOT NULL CHECK (y BETWEEN 0 AND 1),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 4000),
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS library_design_comments_component ON library_design_comments(component_id, created_at);
CREATE TABLE IF NOT EXISTS library_follows (
  follower_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followed_id), CHECK (follower_id <> followed_id)
);
CREATE TABLE IF NOT EXISTS library_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  component_id uuid REFERENCES library_components(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('comment', 'reply', 'rating', 'follow', 'design_comment')),
  is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS library_notifications_user ON library_notifications(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS library_notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferences jsonb NOT NULL DEFAULT '{}'
);

-- Route-level visibility and ownership checks are also required for raw pool queries.
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['library_ratings','library_comments','library_comment_likes','library_views',
    'library_design_comments','library_follows','library_notifications','library_notification_preferences'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
DROP POLICY IF EXISTS library_views_owner ON library_views;
CREATE POLICY library_views_owner ON library_views USING (doable_current_user_id() IS NULL OR user_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR user_id = doable_current_user_id());
DROP POLICY IF EXISTS library_ratings_read ON library_ratings;
CREATE POLICY library_ratings_read ON library_ratings FOR SELECT USING (
  doable_current_user_id() IS NULL OR user_id = doable_current_user_id() OR EXISTS (
    SELECT 1 FROM library_components c WHERE c.id = component_id AND (c.is_public OR c.owner_id = doable_current_user_id())));
DROP POLICY IF EXISTS library_ratings_write ON library_ratings;
CREATE POLICY library_ratings_write ON library_ratings FOR ALL USING (doable_current_user_id() IS NULL OR user_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR user_id = doable_current_user_id());
DROP POLICY IF EXISTS library_comments_read ON library_comments;
CREATE POLICY library_comments_read ON library_comments FOR SELECT USING (doable_current_user_id() IS NULL OR EXISTS (
  SELECT 1 FROM library_components c WHERE c.id = component_id AND (c.is_public OR c.owner_id = doable_current_user_id())));
DROP POLICY IF EXISTS library_comments_write ON library_comments;
CREATE POLICY library_comments_write ON library_comments FOR ALL USING (doable_current_user_id() IS NULL OR author_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR author_id = doable_current_user_id());
DROP POLICY IF EXISTS library_design_comments_read ON library_design_comments;
CREATE POLICY library_design_comments_read ON library_design_comments FOR SELECT USING (doable_current_user_id() IS NULL OR EXISTS (
  SELECT 1 FROM library_components c WHERE c.id = component_id AND (c.is_public OR c.owner_id = doable_current_user_id())));
DROP POLICY IF EXISTS library_design_comments_write ON library_design_comments;
CREATE POLICY library_design_comments_write ON library_design_comments FOR ALL USING (doable_current_user_id() IS NULL OR author_id = doable_current_user_id() OR EXISTS (
  SELECT 1 FROM library_components c WHERE c.id = component_id AND c.owner_id = doable_current_user_id()))
  WITH CHECK (doable_current_user_id() IS NULL OR author_id = doable_current_user_id() OR EXISTS (
    SELECT 1 FROM library_components c WHERE c.id = component_id AND c.owner_id = doable_current_user_id()));
DROP POLICY IF EXISTS library_likes_owner ON library_comment_likes;
CREATE POLICY library_likes_owner ON library_comment_likes USING (doable_current_user_id() IS NULL OR user_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR user_id = doable_current_user_id());
DROP POLICY IF EXISTS library_follows_owner ON library_follows;
CREATE POLICY library_follows_owner ON library_follows USING (doable_current_user_id() IS NULL OR follower_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR follower_id = doable_current_user_id());
DROP POLICY IF EXISTS library_notifications_owner ON library_notifications;
CREATE POLICY library_notifications_owner ON library_notifications USING (doable_current_user_id() IS NULL OR user_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR user_id = doable_current_user_id());
DROP POLICY IF EXISTS library_preferences_owner ON library_notification_preferences;
CREATE POLICY library_preferences_owner ON library_notification_preferences USING (doable_current_user_id() IS NULL OR user_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR user_id = doable_current_user_id());
