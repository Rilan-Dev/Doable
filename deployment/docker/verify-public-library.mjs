import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sql, closeDb } from '/app/services/api/src/db/index.ts';
import { signAccessToken } from '/app/services/api/src/lib/jwt.ts';

const id = randomUUID();
const email = `orbin-library-check-${id}@example.invalid`;
const base = 'http://127.0.0.1:4000';
let created = false;
try {
  await sql`INSERT INTO users(id, email, display_name) VALUES (${id}, ${email}, 'Library check')`;
  created = true;
  const token = await signAccessToken(id, email);
  const request = (path, method = 'GET', body, headers = {}) => fetch(base + path, {
    method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30000),
  });
  const auth = { Authorization: `Bearer ${token}` };
  assert.equal((await request('/components')).status, 401);
  assert.equal((await request('/gallery')).status, 200);
  assert.equal((await request('/collections/public/00000000-0000-4000-8000-000000000000')).status, 404);
  const componentResponse = await request('/components', 'POST', {
    name: 'Disposable library check', language: 'tsx', source: 'export default function Card() { return <p>Ready</p> }',
  }, auth);
  assert.equal(componentResponse.status, 201);
  const component = (await componentResponse.json()).data;
  for (const required of [false, true]) {
    const response = await request('/embeds', 'POST', { componentId: component.id, apiKeyRequired: required }, auth);
    assert.equal(response.status, 201);
    const embed = (await response.json()).data;
    if (required) assert.equal((await request(`/embed/${embed.slug}`)).status, 401);
    const rendered = await request(`/embed/${embed.slug}`, 'GET', undefined, required ? { 'X-Embed-Key': embed.apiKey } : {});
    assert.equal(rendered.status, 200);
    assert.match(rendered.headers.get('Content-Security-Policy') ?? '', /sandbox/);
    assert.match(await rendered.text(), /data:text\/javascript;base64,/);
  }
  console.log('Public library routing, authentication, and sandboxed embeds passed.');
} finally {
  if (created) await sql`DELETE FROM users WHERE id = ${id} AND email = ${email}`;
  await closeDb();
}
