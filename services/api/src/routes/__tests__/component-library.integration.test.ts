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
      CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY, email text, display_name text, avatar_url text, is_platform_admin boolean DEFAULT false);
      CREATE TABLE IF NOT EXISTS projects (id uuid PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS admin_audit_log (actor_id uuid NOT NULL, actor_email text, actor_role text,
        action text, resource_type text, resource_id text, target_user_id uuid, target_workspace_id uuid,
        target_project_id uuid, details jsonb, client_ip inet, user_agent text);
    `);
    await sql.unsafe(await readFile(new URL("../../db/migrations/106_component_library.sql", import.meta.url), "utf8"));
    await sql.unsafe(await readFile(new URL("../../db/migrations/107_library_community.sql", import.meta.url), "utf8"));
    // Migrations must also be safe when an operator reruns them.
    await sql.unsafe(await readFile(new URL("../../db/migrations/107_library_community.sql", import.meta.url), "utf8"));
    const { componentLibraryRoutes: app } = await import("../component-library.js");
    const { adminLibraryRoutes } = await import("../admin-library.js");
    const { signAccessToken } = await import("../../lib/jwt.js");
    const owner = randomUUID(), stranger = randomUUID();
    await sql`INSERT INTO users(id) VALUES (${owner}), (${stranger})`;
    const ownerToken = await signAccessToken(owner, "owner@example.invalid");
    const strangerToken = await signAccessToken(stranger, "stranger@example.invalid");
    function adminRequest(path: string, token?: string, method = "GET", body?: unknown) {
      return adminLibraryRoutes.request(path, { method, headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    }
    assert.equal((await adminRequest("/components")).status, 401);
    assert.equal((await adminRequest("/components", strangerToken)).status, 403);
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
    assert.equal((await request(`/components/${publicComponent.id}/render`)).status, 200);
    assert.equal((await request(`/components/${privateComponent.id}/render`)).status, 404);
    assert.equal((await request(`/components/${privateComponent.id}/render`, strangerToken)).status, 404);
    assert.equal((await request(`/components/${privateComponent.id}/render`, ownerToken)).status, 200);
    const publicSource = await request(`/components/${publicComponent.id}/render`, undefined, "POST");
    assert.equal(publicSource.status, 200);
    assert.equal((await publicSource.json() as any).source, "<p>first</p>");
    assert.equal((await request(`/components/${privateComponent.id}/render`, strangerToken, "POST")).status, 404);
    assert.equal((await request(`/components/${publicComponent.id}/design-comments`)).status, 200);
    assert.equal((await request(`/components/${privateComponent.id}/design-comments`)).status, 404);
    assert.equal((await request(`/components/${publicComponent.id}/versions`, strangerToken)).status, 200);
    assert.equal((await request(`/components/${publicComponent.id}/versions/1`, strangerToken)).status, 200);
    assert.equal((await request(`/components/${privateComponent.id}/versions/1`, strangerToken)).status, 404);
    assert.equal((await request(`/components/${privateComponent.id}`, ownerToken, "PATCH", { isPublic: true })).status, 200);
    assert.equal((await request(`/components/${privateComponent.id}/versions/1`, strangerToken)).status, 404);
    assert.equal((await request(`/components/${privateComponent.id}/versions/2`, strangerToken)).status, 200);
    assert.equal((await request(`/components/${privateComponent.id}`, ownerToken, "PATCH", { isPublic: false })).status, 200);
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
    const matching = (await (await request(`/collections?componentId=${publicComponent.id}`, ownerToken)).json() as any).data;
    assert.deepEqual(matching.map((row: any) => [row.id, row.has_component]), [[collectionId, true]]);
    const unmatched = (await (await request(`/collections?componentId=${privateComponent.id}`, ownerToken)).json() as any).data;
    assert.deepEqual(unmatched.map((row: any) => [row.id, row.has_component]), [[collectionId, false]]);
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
    const ratingPath = `/components/${publicComponent.id}/ratings`;
    assert.equal((await request(ratingPath, strangerToken, "PUT", { rating: 6 })).status, 400);
    assert.equal((await request(ratingPath, strangerToken, "PUT", { rating: 4 })).status, 200);
    assert.equal((await request(ratingPath, strangerToken, "PUT", { rating: 5 })).status, 200);
    const ratings = (await (await request(ratingPath, strangerToken)).json() as any).data;
    assert.equal(ratings.count, 1); assert.equal(ratings.average, 5); assert.equal(ratings.my_rating, 5);
    assert.equal((await request(`/components/${privateComponent.id}/ratings`, strangerToken, "PUT", { rating: 5 })).status, 404);
    const commentsPath = `/components/${publicComponent.id}/comments`;
    const comment = await request(commentsPath, strangerToken, "POST", { content: "A useful component" });
    assert.equal(comment.status, 201, await comment.clone().text());
    const commentId = (await comment.json() as any).data.id;
    assert.equal((await request(commentsPath, ownerToken, "POST", { content: "Thanks", parentId: commentId })).status, 201);
    assert.equal((await request(`/library/comments/${commentId}`, ownerToken, "PATCH", { content: "Hijack" })).status, 404);
    assert.equal((await request(`/library/comments/${commentId}/like`, ownerToken, "PUT")).status, 200);
    assert.equal((await request(`/library/comments/${commentId}`, strangerToken, "PATCH", { content: "Updated" })).status, 200);
    const listed = (await (await request(commentsPath, ownerToken)).json() as any).data;
    assert.equal(listed.length, 2); assert.equal(listed[0].like_count, 1);
    const design = await request(`/components/${privateComponent.id}/design-comments`, ownerToken, "POST", { x: 0.25, y: 0.75, content: "Adjust spacing" });
    assert.equal(design.status, 201, await design.clone().text());
    const designId = (await design.json() as any).data.id;
    assert.equal((await request(`/components/${privateComponent.id}/design-comments`, strangerToken)).status, 404);
    assert.equal((await request(`/library/design-comments/${designId}`, strangerToken, "PATCH", { resolved: true })).status, 404);
    assert.equal((await request(`/library/design-comments/${designId}`, ownerToken, "PATCH", { resolved: true })).status, 200);
    assert.equal((await request(`/library/users/${owner}/follow`, strangerToken, "PUT")).status, 200);
    assert.equal((await request(`/library/users/${owner}/follow`, strangerToken, "PUT")).status, 200);
    const profile = (await (await request(`/library/users/${owner}`, strangerToken)).json() as any).data;
    assert.equal(profile.followers, 1); assert.equal(profile.is_following, true);
    assert.equal((await request(`/library/users/${owner}/follow`, ownerToken, "PUT")).status, 400);
    const notices = (await (await request("/library/notifications", ownerToken)).json() as any).data;
    assert.ok(notices.some((n: any) => n.kind === "follow"));
    assert.equal((await request("/library/notifications", ownerToken, "PATCH", {})).status, 200);
    assert.equal((await request("/library/notification-preferences", ownerToken, "PUT", { rating: false })).status, 200);
    const publicCollection = (await (await request(`/collections/public/${collectionId}`)).json() as any).data;
    assert.equal(publicCollection.items.length, 1);
    assert.equal((await request(`/collections/public/${collectionId}`)).status, 200);
    assert.equal((await request(`/components/${publicComponent.id}/view`, strangerToken, "POST")).status, 200);
    assert.equal((await request(`/components/${publicComponent.id}/view`, strangerToken, "POST")).status, 200);
    const sorted = (await (await request("/gallery?sort=popular&type=custom")).json() as any).data;
    assert.equal(sorted[0].id, publicComponent.id); assert.equal(Number(sorted[0].view_count), 1);
    assert.equal((await request(`/library/components/${publicComponent.id}/featured`, strangerToken, "PUT", { featured: true })).status, 403);
    await sql`UPDATE users SET is_platform_admin = true WHERE id = ${owner}`;
    assert.equal((await request(`/library/components/${publicComponent.id}/featured`, ownerToken, "PUT", { featured: true })).status, 200);
    const adminList = await adminRequest("/components?limit=1", ownerToken);
    assert.equal(adminList.status, 200, await adminList.clone().text());
    assert.equal((await (await adminList.json() as any).data).length, 1);
    assert.equal((await adminRequest(`/components/${publicComponent.id}`, strangerToken, "PATCH", { featured: false })).status, 403);
    const dependent = await create({ name: "Dependent", language: "html", isPublic: true, deps: [publicComponent.id] });
    assert.equal((await adminRequest(`/components/${publicComponent.id}`, ownerToken, "PATCH", { isPublic: false })).status, 409);
    assert.equal((await request(`/components/${publicComponent.id}`, ownerToken, "PATCH", { isPublic: false })).status, 409);
    assert.equal((await adminRequest(`/components/${dependent.id}`, ownerToken, "DELETE")).status, 200);
    assert.equal((await adminRequest(`/components/${publicComponent.id}`, ownerToken, "PATCH", { featured: false, category: "Reviewed" })).status, 200);
    const moderatedEmbed = await request("/embeds", ownerToken, "POST", { componentId: publicComponent.id });
    const { id: moderatedId, slug: moderatedSlug } = (await moderatedEmbed.json() as any).data;
    const paused = await adminRequest(`/embeds/${moderatedId}`, ownerToken, "PATCH", { isActive: false, apiKeyRequired: true });
    assert.equal(paused.status, 200, await paused.clone().text());
    const moderatedKey = (await paused.json() as any).data.apiKey;
    assert.ok(moderatedKey); assert.equal((await request(`/embed/${moderatedSlug}`)).status, 404);
    assert.equal((await adminRequest(`/embeds/${moderatedId}`, ownerToken, "PATCH", { isActive: true })).status, 200);
    assert.equal((await request(`/embed/${moderatedSlug}`)).status, 401);
    assert.equal((await request(`/embed/${moderatedSlug}`, undefined, "GET", undefined, { "X-Embed-Key": moderatedKey })).status, 200);
    assert.equal((await adminRequest(`/embeds/${moderatedId}`, strangerToken, "DELETE")).status, 403);
    assert.equal((await adminRequest(`/embeds/${moderatedId}`, ownerToken, "DELETE")).status, 200);
    const audit = await sql`SELECT action FROM admin_audit_log WHERE actor_id = ${owner}`;
    assert.ok(audit.some(row => row.action === "library.component.delete"));
    assert.ok(audit.some(row => row.action === "library.embed.update"));
    const facets = (await (await request("/gallery/facets")).json() as any).data;
    assert.ok(facets.types.some((t: any) => t.type === "custom"));
    const changedEmbed = await request(`/embeds/${embedId}`, ownerToken, "PATCH", { rotateKey: true, isActive: false });
    const newKey = (await changedEmbed.json() as any).data.apiKey;
    assert.equal((await request(`/embed/${slug}`, undefined, "GET", undefined, { "X-Embed-Key": newKey, Origin: "https://example.com" })).status, 404);
    assert.equal((await request(`/embeds/${embedId}`, strangerToken, "PATCH", { isActive: true })).status, 404);
    assert.equal((await request(`/embeds/${embedId}`, ownerToken, "PATCH", { isActive: true })).status, 200);
    assert.equal((await request(`/embed/${slug}`, undefined, "GET", undefined, { "X-Embed-Key": apiKey, Origin: "https://example.com" })).status, 401);
    const reactComponent = await create({ name: "React", language: "tsx", source: "export default function Card({name}) { return <p>Hello {name}</p> }" });
    const reactEmbed = await request("/embeds", ownerToken, "POST", { componentId: reactComponent.id, props: { name: "</script>" } });
    assert.equal(reactEmbed.status, 201, await reactEmbed.clone().text());
    const reactSlug = (await reactEmbed.json() as any).data.slug;
    const reactResponse = await request(`/embed/${reactSlug}`);
    assert.equal(reactResponse.status, 200);
    const document = await reactResponse.text();
    assert.match(document, /document\.createElement\("script"\)/); assert.ok(!document.includes('"</script>"'));
    const badEdit = await request(`/components/${reactComponent.id}`, ownerToken, "PATCH", { source: "import fs from 'node:fs'; export default fs" });
    assert.equal(badEdit.status, 400, await badEdit.clone().text());
    assert.equal((await request(`/embed/${reactSlug}`)).status, 200);
    const exported = await request(`/components/${reactComponent.id}/export?format=source`, ownerToken);
    assert.equal(exported.status, 200); assert.match(await exported.text(), /export default function Card/);
    await sql`DELETE FROM users WHERE id IN ${sql([owner, stranger])}`;
  } finally { await closeDb(); }
});
