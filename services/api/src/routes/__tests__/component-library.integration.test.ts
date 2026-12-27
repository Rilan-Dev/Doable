import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

const testUrl = process.env.ORBIN_AGENT_TEST_DATABASE_URL;
test("component library enforces ownership, versions, collections and embed access", { skip: !testUrl }, async () => {
  process.env.DATABASE_URL = testUrl;
  const { sql, closeDb } = await import("../../db/index.js");
  const [database] = await sql`SELECT current_database() AS name`;
  assert.match(database?.name ?? "", /^orbin_agent_test_[a-z0-9_]+$/);
  try {
    await sql.unsafe(`
      CREATE EXTENSION IF NOT EXISTS pgcrypto;
      CREATE OR REPLACE FUNCTION doable_current_user_id() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
      CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS projects (id uuid PRIMARY KEY);
    `);
    await sql.unsafe(await readFile(new URL("../../db/migrations/106_component_library.sql", import.meta.url), "utf8"));
    const { componentLibraryRoutes: app } = await import("../component-library.js");
    const { signAccessToken } = await import("../../lib/jwt.js");
    const owner = randomUUID(), stranger = randomUUID();
    await sql`INSERT INTO users(id) VALUES (${owner}), (${stranger})`;
    const ownerToken = await signAccessToken(owner, "owner@example.invalid");
    const strangerToken = await signAccessToken(stranger, "stranger@example.invalid");
    async function request(path: string, token?: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
      return app.request(path, { method, headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers,
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    }
    async function create(body: unknown) {
      const response = await request("/components", ownerToken, "POST", body);
      assert.equal(response.status, 201, await response.clone().text());
      return (await response.json() as any).data;
    }
    assert.equal((await request("/components")).status, 401);
    const privateComponent = await create({ name: "Private", language: "html", source: "<p>private</p>" });
    assert.equal((await request(`/components/${privateComponent.id}`, strangerToken)).status, 404);
    assert.equal((await request(`/components/${privateComponent.id}`, strangerToken, "DELETE")).status, 404);
    const badPublic = await request("/components", ownerToken, "POST", {
      name: "Bad", isPublic: true, deps: [privateComponent.id],
    });
    assert.equal(badPublic.status, 400);
    const publicComponent = await create({ name: "Public", language: "html", isPublic: true, source: "<p>first</p>" });
    assert.equal((await request(`/components/${publicComponent.id}`, strangerToken)).status, 200);
    assert.equal((await request(`/components/${publicComponent.id}`, strangerToken, "PATCH", { name: "Hijacked" })).status, 404);
    assert.equal((await request(`/components/${publicComponent.id}`, ownerToken, "PATCH", { source: "<p>second</p>" })).status, 200);
    const restored = await request(`/components/${publicComponent.id}/versions/1/restore`, ownerToken, "POST");
    assert.equal(restored.status, 200, await restored.clone().text());
    assert.equal((await restored.json() as any).data.source, "<p>first</p>");
    const collection = await request("/collections", ownerToken, "POST", { name: "Collection", isPublic: true });
    const collectionId = (await collection.json() as any).data.id;
    assert.equal((await request(`/collections/${collectionId}/items`, strangerToken, "POST", { componentId: publicComponent.id })).status, 404);
    assert.equal((await request(`/collections/${collectionId}/items`, ownerToken, "POST", { componentId: publicComponent.id })).status, 201);
    assert.equal((await request(`/collections/${collectionId}`, strangerToken, "PATCH", { name: "Hijacked" })).status, 404);
    const privateRender = await request(`/components/${publicComponent.id}/render`, strangerToken);
    assert.equal(privateRender.status, 200);
    assert.match(privateRender.headers.get("Content-Security-Policy") ?? "", /frame-ancestors 'none'/);
    const embed = await request("/embeds", ownerToken, "POST", {
      componentId: privateComponent.id, allowedOrigins: ["https://example.com"], apiKeyRequired: true,
    });
    const { id: embedId, slug, apiKey } = (await embed.json() as any).data;
    assert.equal((await request(`/embed/${slug}`)).status, 401);
    assert.equal((await request(`/embeds/${embedId}`, strangerToken)).status, 404);
    assert.equal((await request(`/embed/${slug}`, undefined, "OPTIONS", undefined, { Origin: "https://example.com" })).status, 204);
    assert.equal((await request(`/embed/${slug}`, undefined, "GET", undefined, { "X-Embed-Key": apiKey, Origin: "https://bad.example" })).status, 403);
    const rendered = await request(`/embed/${slug}`, undefined, "GET", undefined, { "X-Embed-Key": apiKey, Origin: "https://example.com" });
    assert.equal(rendered.status, 200);
    assert.match(rendered.headers.get("Content-Security-Policy") ?? "", /sandbox/);
    assert.match(rendered.headers.get("Content-Security-Policy") ?? "", /frame-ancestors https:\/\/example\.com/);
    assert.equal(await rendered.text(), "<p>private</p>");
    const openEmbed = await request("/embeds", ownerToken, "POST", { componentId: publicComponent.id });
    const openSlug = (await openEmbed.json() as any).data.slug;
    const openRender = await request(`/embed/${openSlug}`);
    assert.match(openRender.headers.get("Content-Security-Policy") ?? "", /frame-ancestors \*/);
    const gallery = await request("/gallery");
    assert.equal(gallery.status, 200);
    assert.ok(!(await gallery.text()).includes(privateComponent.id));
    await sql`DELETE FROM users WHERE id IN ${sql([owner, stranger])}`;
  } finally { await closeDb(); }
});
