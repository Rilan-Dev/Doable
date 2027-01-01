#!/usr/bin/env node
// Local test helper: apply every migration to the embedded PostgreSQL.
// The embedded server has no pgvector, so the single `CREATE EXTENSION "vector"`
// statement is skipped (no migration uses the vector type). Production is not touched.
const postgres = require("postgres");
const fs = require("fs");
const path = require("path");

const primary = path.join(__dirname, "..", "src", "db", "migrations");
const secondary = path.resolve(__dirname, "..", "..", "..", "packages", "db", "migrations");
const files = new Map();
for (const dir of [secondary, primary]) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) if (f.endsWith(".sql")) files.set(f, path.join(dir, f));
}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });
(async () => {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  const applied = new Set((await sql`SELECT name FROM schema_migrations`).map((r) => r.name));
  let n = 0;
  for (const name of [...files.keys()].sort()) {
    if (applied.has(name)) continue;
    const content = fs
      .readFileSync(files.get(name), "utf8")
      .replace(/^\s*CREATE EXTENSION IF NOT EXISTS "vector";\s*$/im, "");
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(content);
        await tx`INSERT INTO schema_migrations (name) VALUES (${name})`;
      });
      n++;
    } catch (e) {
      // Same tolerance as the standard runner: "already exists" means an earlier
      // migration (shared package) created the object.
      if (["42P07", "42701", "42710", "42723", "42P16", "42525"].includes(e.code)) {
        await sql`INSERT INTO schema_migrations (name) VALUES (${name})`;
        n++;
        continue;
      }
      console.log(`FAILED ${name}: ${e.code} ${String(e.message).slice(0, 200)}`);
      process.exitCode = 1;
      break;
    }
  }
  const total = await sql`SELECT count(*)::int AS n FROM schema_migrations`;
  console.log(`applied ${n} now, ${total[0].n} migrations in total`);
  await sql.end();
})();
