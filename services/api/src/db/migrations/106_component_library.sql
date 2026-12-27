-- A reusable component library, separate from project deployment listings.
CREATE TABLE IF NOT EXISTS library_components (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id uuid REFERENCES projects(id) ON DELETE SET NULL,
  forked_from_id uuid REFERENCES library_components(id) ON DELETE SET NULL,
  name text NOT NULL, description text NOT NULL DEFAULT '',
  type text NOT NULL DEFAULT 'custom', language text NOT NULL DEFAULT 'tsx',
  source text NOT NULL DEFAULT '', schema_json jsonb NOT NULL DEFAULT '{}',
  props_json jsonb NOT NULL DEFAULT '{}', tags text[] NOT NULL DEFAULT '{}',
  is_public boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS library_components_owner ON library_components(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS library_components_public ON library_components(updated_at DESC) WHERE is_public;
CREATE TABLE IF NOT EXISTS library_component_versions (
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  version integer NOT NULL, snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(component_id, version)
);
CREATE TABLE IF NOT EXISTS library_component_dependencies (
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  dependency_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  PRIMARY KEY(component_id, dependency_id), CHECK(component_id <> dependency_id)
);
CREATE TABLE IF NOT EXISTS library_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL, description text NOT NULL DEFAULT '', is_public boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS library_collection_items (
  collection_id uuid NOT NULL REFERENCES library_collections(id) ON DELETE CASCADE,
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(collection_id, component_id)
);
CREATE TABLE IF NOT EXISTS library_embeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  component_id uuid NOT NULL REFERENCES library_components(id) ON DELETE CASCADE,
  name text NOT NULL, allowed_origins text[] NOT NULL DEFAULT '{}',
  api_key_hash text, theme text NOT NULL DEFAULT 'auto', width text NOT NULL DEFAULT '100%',
  height text NOT NULL DEFAULT '320', props_json jsonb NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
-- API routes also enforce ownership and public visibility on every operation.
ALTER TABLE library_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_components FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS library_components_read ON library_components;
CREATE POLICY library_components_read ON library_components FOR SELECT
  USING (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id() OR is_public);
DROP POLICY IF EXISTS library_components_write ON library_components;
CREATE POLICY library_components_write ON library_components FOR ALL
  USING (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id());
ALTER TABLE library_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_collections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS library_collections_read ON library_collections;
CREATE POLICY library_collections_read ON library_collections FOR SELECT
  USING (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id() OR is_public);
DROP POLICY IF EXISTS library_collections_write ON library_collections;
CREATE POLICY library_collections_write ON library_collections FOR ALL
  USING (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id());
ALTER TABLE library_embeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_embeds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS library_embeds_owner ON library_embeds;
CREATE POLICY library_embeds_owner ON library_embeds
  USING (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id())
  WITH CHECK (doable_current_user_id() IS NULL OR owner_id = doable_current_user_id());
ALTER TABLE library_component_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_component_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS library_versions_owner ON library_component_versions;
CREATE POLICY library_versions_owner ON library_component_versions
  USING (doable_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM library_components c WHERE c.id = component_id AND c.owner_id = doable_current_user_id()))
  WITH CHECK (doable_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM library_components c WHERE c.id = component_id AND c.owner_id = doable_current_user_id()));
ALTER TABLE library_component_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_component_dependencies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS library_dependencies_owner ON library_component_dependencies;
CREATE POLICY library_dependencies_owner ON library_component_dependencies
  USING (doable_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM library_components c WHERE c.id = component_id AND c.owner_id = doable_current_user_id()))
  WITH CHECK (doable_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM library_components c WHERE c.id = component_id AND c.owner_id = doable_current_user_id()));
ALTER TABLE library_collection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_collection_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS library_items_owner ON library_collection_items;
CREATE POLICY library_items_owner ON library_collection_items
  USING (doable_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM library_collections c WHERE c.id = collection_id AND c.owner_id = doable_current_user_id()))
  WITH CHECK (doable_current_user_id() IS NULL OR EXISTS (
    SELECT 1 FROM library_collections c WHERE c.id = collection_id AND c.owner_id = doable_current_user_id()));
