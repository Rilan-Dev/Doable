-- Dynamic platform theme engine.
-- Administrators manage themes (three colors + Glassmorphism preference) in
-- platform_themes, publish immutable snapshots into platform_theme_versions,
-- and the single platform_theme_settings row points at the active snapshot.
-- Seeded with the initial theme library; Royal Monarch is the default.
CREATE SEQUENCE IF NOT EXISTS platform_theme_version_seq START 1;

CREATE TABLE IF NOT EXISTS platform_themes (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  description text,
  primary_color text NOT NULL CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  secondary_color text NOT NULL CHECK (secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text NOT NULL CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  glassmorphism_enabled boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  is_preset boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Theme names are unique among active library entries; archived themes may share names.
CREATE UNIQUE INDEX IF NOT EXISTS platform_themes_active_name_unique
  ON platform_themes (lower(name)) WHERE enabled = true;
CREATE INDEX IF NOT EXISTS platform_themes_enabled ON platform_themes (enabled, name);

COMMENT ON TABLE platform_themes IS
  'Admin-managed platform themes. Visual input is exactly three hex colors plus a Glassmorphism preference.';

CREATE TABLE IF NOT EXISTS platform_theme_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL UNIQUE,
  theme_id text NOT NULL REFERENCES platform_themes(id) ON DELETE RESTRICT,
  name text NOT NULL,
  primary_color text NOT NULL CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  secondary_color text NOT NULL CHECK (secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text NOT NULL CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  glassmorphism_enabled boolean NOT NULL DEFAULT true,
  note text,
  published_by uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_theme_versions_theme ON platform_theme_versions (theme_id, version DESC);
CREATE INDEX IF NOT EXISTS platform_theme_versions_recent ON platform_theme_versions (published_at DESC);

COMMENT ON TABLE platform_theme_versions IS
  'Immutable snapshots of every published theme configuration. Rollback republishes an older snapshot.';

CREATE TABLE IF NOT EXISTS platform_theme_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_theme_id text REFERENCES platform_themes(id) ON DELETE RESTRICT,
  active_version integer REFERENCES platform_theme_versions(version) ON DELETE RESTRICT,
  glassmorphism_enabled boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE platform_theme_settings IS
  'Singleton row (id = 1): the active published theme version and the global Glassmorphism switch.';

-- ─── Seed the initial theme library (idempotent) ──────────────────────────
INSERT INTO platform_themes (id, name, description, primary_color, secondary_color, accent_color, glassmorphism_enabled, is_preset, version)
VALUES
  ('cyber-terminal',    'Cyber Terminal',    'Cyan interaction color on a deep navy canvas with amber highlights.',      '#06B6D4', '#0B1120', '#F59E0B', true,  true, 1),
  ('royal-sovereign',   'Royal Sovereign',   'Regal violet primary with imperial gold accents on midnight.',             '#6320AC', '#0B0C16', '#D4AF37', true,  true, 1),
  ('royal-monarch',     'Royal Monarch',     'Royal blue, imperial midnight surfaces and imperial gold highlights.',     '#1D4ED8', '#0D1122', '#D4AF37', true,  true, 1),
  ('serene-sanctuary',  'Serene Sanctuary',  'Muted teal with warm sand accents for a calm workspace.',                  '#508B8E', '#161E21', '#E4B184', false, true, 1),
  ('aurora-meadow',     'Aurora Meadow',     'Bright teal interactions with a coral accent.',                            '#2DD4BF', '#0D1513', '#F97316', true,  true, 1),
  ('sunset-eclipse',    'Sunset Eclipse',    'Warm orange interactions with a soft violet accent.',                      '#F97316', '#140E15', '#A78BFA', true,  true, 1),
  ('amber-abyss',       'Amber Abyss',       'Deep amber primary and accents on a near-black canvas.',                  '#D97706', '#080A0F', '#F97316', false, true, 1),
  ('cosmic-violet',     'Cosmic Violet',     'Indigo interactions with lilac highlights in deep space.',                 '#6366F1', '#07080D', '#A78BFA', true,  true, 1),
  ('crimson-eclipse',   'Crimson Eclipse',   'Crimson interactions with golden highlights.',                             '#F43F5E', '#0A070D', '#F59E0B', true,  true, 1),
  ('polar-night',       'Polar Night',       'Glacial blue on arctic darkness with an icy accent.',                      '#0284C7', '#060A12', '#93C5FD', true,  true, 1),
  ('electric-cobalt',   'Electric Cobalt',   'Cobalt interactions on pure black; designed for glass effects.',           '#173FAD', '#050505', '#93C5FD', true,  true, 1),
  ('acid-velocity',     'Acid Velocity',     'Electric blue with a high-voltage lime accent.',                           '#1558C9', '#030407', '#D4FF24', true,  true, 1),
  ('crimson-forest',    'Crimson Forest',    'Deep crimson interactions on a forest-dark canvas.',                       '#A31C1B', '#06110C', '#171717', false, true, 1)
ON CONFLICT (id) DO NOTHING;

-- Publish the default theme once so the platform always has an active version.
INSERT INTO platform_theme_versions (version, theme_id, name, primary_color, secondary_color, accent_color, glassmorphism_enabled, note)
SELECT nextval('platform_theme_version_seq'), t.id, t.name, t.primary_color, t.secondary_color, t.accent_color, t.glassmorphism_enabled, 'Initial default theme'
FROM platform_themes t
WHERE t.id = 'royal-monarch'
  AND NOT EXISTS (SELECT 1 FROM platform_theme_versions);

INSERT INTO platform_theme_settings (id, active_theme_id, active_version, glassmorphism_enabled)
SELECT 1, 'royal-monarch', (SELECT min(version) FROM platform_theme_versions WHERE theme_id = 'royal-monarch'), true
WHERE NOT EXISTS (SELECT 1 FROM platform_theme_settings);
