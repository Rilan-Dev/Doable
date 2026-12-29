/**
 * Data access for the dynamic platform theme engine.
 *
 * Tables (migration 108): platform_themes, platform_theme_versions,
 * platform_theme_settings. Visual configuration is exactly three hex colors
 * plus a Glassmorphism flag; every publish is an immutable version snapshot
 * and a single settings row points at the active snapshot.
 */
import type postgres from "postgres";

export interface PlatformThemeRow {
  id: string;
  name: string;
  description: string | null;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  glassmorphism_enabled: boolean;
  enabled: boolean;
  is_preset: boolean;
  version: number;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface PlatformThemeVersionRow {
  id: string;
  version: number;
  theme_id: string;
  name: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  glassmorphism_enabled: boolean;
  note: string | null;
  published_by: string | null;
  published_at: Date;
}

export interface PlatformThemeSettingsRow {
  active_theme_id: string | null;
  active_version: number | null;
  glassmorphism_enabled: boolean;
  updated_by: string | null;
  updated_at: Date;
}

/** The active published configuration, resolved from settings + snapshot. */
export interface ActivePlatformThemeRow extends PlatformThemeVersionRow {
  glassmorphism_enabled: boolean;
  settings_updated_at: Date | null;
}

export interface CreateThemeInput {
  id: string;
  name: string;
  description: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  glassmorphismEnabled: boolean;
  isPreset: boolean;
  createdBy: string | null;
}

export interface UpdateThemeInput {
  name?: string;
  description?: string | null;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  glassmorphismEnabled?: boolean;
}

export interface PublishInput {
  themeId: string;
  publishedBy: string | null;
  /** Override the global Glassmorphism state; omitted keeps the current state. */
  glassmorphismEnabled?: boolean;
  note?: string | null;
}

const THEME_COLUMNS = `id, name, description, primary_color, secondary_color, accent_color,
  glassmorphism_enabled, enabled, is_preset, version, created_by, updated_by, created_at, updated_at`;

const VERSION_COLUMNS = `id, version, theme_id, name, primary_color, secondary_color, accent_color,
  glassmorphism_enabled, note, published_by, published_at`;

type Tx = postgres.Sql;

export function platformThemeQueries(sql: postgres.Sql) {
  async function getSettingsTx(q: Tx): Promise<PlatformThemeSettingsRow> {
    const [row] = await q<PlatformThemeSettingsRow[]>`
      SELECT active_theme_id, active_version, glassmorphism_enabled, updated_by, updated_at
      FROM platform_theme_settings WHERE id = 1
    `;
    if (row) return row;
    // Fresh database or rolled-back seed: create the singleton lazily.
    const [created] = await q<PlatformThemeSettingsRow[]>`
      INSERT INTO platform_theme_settings (id, glassmorphism_enabled)
      VALUES (1, true)
      ON CONFLICT (id) DO UPDATE SET updated_at = now()
      RETURNING active_theme_id, active_version, glassmorphism_enabled, updated_by, updated_at
    `;
    return created!;
  }

  async function activeTx(q: Tx): Promise<ActivePlatformThemeRow | null> {
    const settings = await getSettingsTx(q);
    if (settings.active_version === null) return null;
    const [row] = await q<PlatformThemeVersionRow[]>`
      SELECT ${sql.unsafe(VERSION_COLUMNS)} FROM platform_theme_versions v
      WHERE v.version = ${settings.active_version}
    `;
    if (!row) return null;
    // The global switch is authoritative for the effective Glassmorphism state.
    return { ...row, glassmorphism_enabled: settings.glassmorphism_enabled, settings_updated_at: settings.updated_at };
  }

  return {
    async listThemes(includeArchived = false): Promise<PlatformThemeRow[]> {
      return sql<PlatformThemeRow[]>`
        SELECT ${sql.unsafe(THEME_COLUMNS)} FROM platform_themes
        ${includeArchived ? sql`` : sql`WHERE enabled = true`}
        ORDER BY is_preset DESC, name ASC
      `;
    },

    async getTheme(id: string): Promise<PlatformThemeRow | null> {
      const [row] = await sql<PlatformThemeRow[]>`
        SELECT ${sql.unsafe(THEME_COLUMNS)} FROM platform_themes WHERE id = ${id}
      `;
      return row ?? null;
    },

    async findThemeByName(name: string, excludeId?: string): Promise<PlatformThemeRow | null> {
      const [row] = await sql<PlatformThemeRow[]>`
        SELECT ${sql.unsafe(THEME_COLUMNS)} FROM platform_themes
        WHERE lower(name) = lower(${name}) AND enabled = true
          ${excludeId ? sql`AND id <> ${excludeId}` : sql``}
      `;
      return row ?? null;
    },

    async createTheme(input: CreateThemeInput): Promise<PlatformThemeRow> {
      const [row] = await sql<PlatformThemeRow[]>`
        INSERT INTO platform_themes
          (id, name, description, primary_color, secondary_color, accent_color,
           glassmorphism_enabled, enabled, is_preset, version, created_by, updated_by)
        VALUES
          (${input.id}, ${input.name}, ${input.description}, ${input.primaryColor}, ${input.secondaryColor},
           ${input.accentColor}, ${input.glassmorphismEnabled}, true, ${input.isPreset}, 0,
           ${input.createdBy}, ${input.createdBy})
        RETURNING ${sql.unsafe(THEME_COLUMNS)}
      `;
      return row!;
    },

    async updateTheme(id: string, patch: UpdateThemeInput, updatedBy: string | null): Promise<PlatformThemeRow | null> {
      const [row] = await sql<PlatformThemeRow[]>`
        UPDATE platform_themes SET
          name = COALESCE(${patch.name ?? null}, name),
          description = CASE WHEN ${patch.description === undefined} THEN description ELSE ${patch.description ?? null} END,
          primary_color = COALESCE(${patch.primaryColor ?? null}, primary_color),
          secondary_color = COALESCE(${patch.secondaryColor ?? null}, secondary_color),
          accent_color = COALESCE(${patch.accentColor ?? null}, accent_color),
          glassmorphism_enabled = COALESCE(${patch.glassmorphismEnabled ?? null}, glassmorphism_enabled),
          updated_by = ${updatedBy},
          updated_at = now()
        WHERE id = ${id}
        RETURNING ${sql.unsafe(THEME_COLUMNS)}
      `;
      return row ?? null;
    },

    async setThemeEnabled(id: string, enabled: boolean, updatedBy: string | null): Promise<PlatformThemeRow | null> {
      const [row] = await sql<PlatformThemeRow[]>`
        UPDATE platform_themes SET enabled = ${enabled}, updated_by = ${updatedBy}, updated_at = now()
        WHERE id = ${id}
        RETURNING ${sql.unsafe(THEME_COLUMNS)}
      `;
      return row ?? null;
    },

    async getSettings(): Promise<PlatformThemeSettingsRow> {
      return getSettingsTx(sql);
    },

    async getActive(): Promise<ActivePlatformThemeRow | null> {
      return activeTx(sql);
    },

    async listVersions(limit = 30, themeId?: string): Promise<PlatformThemeVersionRow[]> {
      return sql<PlatformThemeVersionRow[]>`
        SELECT ${sql.unsafe(VERSION_COLUMNS)} FROM platform_theme_versions
        ${themeId ? sql`WHERE theme_id = ${themeId}` : sql``}
        ORDER BY version DESC LIMIT ${limit}
      `;
    },

    async getVersion(id: string): Promise<PlatformThemeVersionRow | null> {
      const [row] = await sql<PlatformThemeVersionRow[]>`
        SELECT ${sql.unsafe(VERSION_COLUMNS)} FROM platform_theme_versions WHERE id = ${id}
      `;
      return row ?? null;
    },

    async getLatestVersionForTheme(themeId: string): Promise<PlatformThemeVersionRow | null> {
      const [row] = await sql<PlatformThemeVersionRow[]>`
        SELECT ${sql.unsafe(VERSION_COLUMNS)} FROM platform_theme_versions
        WHERE theme_id = ${themeId} ORDER BY version DESC LIMIT 1
      `;
      return row ?? null;
    },

    /**
     * Make a theme active. Creates a new immutable snapshot when its current
     * configuration differs from its latest snapshot; otherwise re-uses the
     * existing one. The settings row is locked for the whole transaction so
     * concurrent administrators cannot interleave publishes.
     */
    async publish(input: PublishInput): Promise<{ version: PlatformThemeVersionRow; previousVersion: number | null; created: boolean }> {
      return sql.begin(async (tx) => {
        const txn = tx as unknown as postgres.Sql;
        await txn`SELECT active_version FROM platform_theme_settings WHERE id = 1 FOR UPDATE`;
        const settings = await getSettingsTx(txn);
        const [theme] = await txn<PlatformThemeRow[]>`
          SELECT ${sql.unsafe(THEME_COLUMNS)} FROM platform_themes WHERE id = ${input.themeId}
        `;
        if (!theme) throw new ThemeError("Theme not found", 404);
        if (!theme.enabled) throw new ThemeError("Theme is archived and cannot be published", 409);

        const glass = input.glassmorphismEnabled ?? settings.glassmorphism_enabled;
        const [latest] = await txn<PlatformThemeVersionRow[]>`
          SELECT ${sql.unsafe(VERSION_COLUMNS)} FROM platform_theme_versions
          WHERE theme_id = ${theme.id} ORDER BY version DESC LIMIT 1
        `;
        const unchanged = latest &&
          latest.name === theme.name &&
          latest.primary_color === theme.primary_color &&
          latest.secondary_color === theme.secondary_color &&
          latest.accent_color === theme.accent_color;

        let versionRow: PlatformThemeVersionRow;
        let created = false;
        if (unchanged) {
          versionRow = latest!;
        } else {
          const [inserted] = await txn<PlatformThemeVersionRow[]>`
            INSERT INTO platform_theme_versions
              (version, theme_id, name, primary_color, secondary_color, accent_color, glassmorphism_enabled, note, published_by)
            VALUES
              (nextval('platform_theme_version_seq'), ${theme.id}, ${theme.name}, ${theme.primary_color},
               ${theme.secondary_color}, ${theme.accent_color}, ${glass}, ${input.note ?? null}, ${input.publishedBy})
            RETURNING ${sql.unsafe(VERSION_COLUMNS)}
          `;
          versionRow = inserted!;
          created = true;
          await txn`UPDATE platform_themes SET version = version + 1, updated_at = now() WHERE id = ${theme.id}`;
        }

        const previousVersion = settings.active_version;
        await txn`
          UPDATE platform_theme_settings
          SET active_theme_id = ${theme.id}, active_version = ${versionRow.version},
              glassmorphism_enabled = ${glass}, updated_by = ${input.publishedBy}, updated_at = now()
          WHERE id = 1
        `;
        return { version: versionRow!, previousVersion, created };
      });
    },

    /** Point the active setting at an existing snapshot and restore its recorded effects state. */
    async activateVersion(versionId: string, updatedBy: string | null): Promise<{ version: PlatformThemeVersionRow; previousVersion: number | null }> {
      return sql.begin(async (tx) => {
        const txn = tx as unknown as postgres.Sql;
        await txn`SELECT active_version FROM platform_theme_settings WHERE id = 1 FOR UPDATE`;
        const settings = await getSettingsTx(txn);
        const [target] = await txn<PlatformThemeVersionRow[]>`
          SELECT ${sql.unsafe(VERSION_COLUMNS)} FROM platform_theme_versions WHERE id = ${versionId}
        `;
        if (!target) throw new ThemeError("Theme version not found", 404);
        // An archived theme becomes active again when one of its snapshots is restored.
        await txn`UPDATE platform_themes SET enabled = true, updated_at = now() WHERE id = ${target.theme_id} AND enabled = false`;
        await txn`
          UPDATE platform_theme_settings
          SET active_theme_id = ${target.theme_id}, active_version = ${target.version},
              glassmorphism_enabled = ${target.glassmorphism_enabled}, updated_by = ${updatedBy}, updated_at = now()
          WHERE id = 1
        `;
        return { version: target!, previousVersion: settings.active_version };
      });
    },

    async setGlassmorphism(enabled: boolean, updatedBy: string | null): Promise<PlatformThemeSettingsRow> {
      const [row] = await sql<PlatformThemeSettingsRow[]>`
        INSERT INTO platform_theme_settings (id, glassmorphism_enabled, updated_by, updated_at)
        VALUES (1, ${enabled}, ${updatedBy}, now())
        ON CONFLICT (id) DO UPDATE
          SET glassmorphism_enabled = EXCLUDED.glassmorphism_enabled,
              updated_by = EXCLUDED.updated_by, updated_at = now()
        RETURNING active_theme_id, active_version, glassmorphism_enabled, updated_by, updated_at
      `;
      return row!;
    },
  };
}

/** Domain error carrying an HTTP status, mapped by the theme routes' onError. */
export class ThemeError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "ThemeError";
  }
}
