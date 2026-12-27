import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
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
  assert.equal((await request('/admin/library/components', 'GET', undefined, auth)).status, 403);
  assert.equal((await request('/gallery')).status, 200);
  assert.equal((await request('/collections/public/00000000-0000-4000-8000-000000000000')).status, 404);
  const componentResponse = await request('/components', 'POST', {
    name: 'Disposable library check', language: 'tsx', source: 'export default function Card() { return <p>Ready</p> }',
  }, auth);
  assert.equal(componentResponse.status, 201);
  const component = (await componentResponse.json()).data;
  const createdEmbeds = [];
  for (const required of [false, true]) {
    const response = await request('/embeds', 'POST', { componentId: component.id, apiKeyRequired: required }, auth);
    assert.equal(response.status, 201);
    const embed = (await response.json()).data;
    createdEmbeds.push(embed);
    if (required) assert.equal((await request(`/embed/${embed.slug}`)).status, 401);
    const rendered = await request(`/embed/${embed.slug}`, 'GET', undefined, required ? { 'X-Embed-Key': embed.apiKey } : {});
    assert.equal(rendered.status, 200);
    assert.match(rendered.headers.get('Content-Security-Policy') ?? '', /sandbox/);
    const html = await rendered.text();
    assert.match(html, /document\.createElement\("script"\)/);
    if (!required) {
      const require = createRequire('/app/services/api/package.json');
      const browser = await require('puppeteer').launch({
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium',
        headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        const page = await browser.newPage();
        await page.setContent(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'"><iframe sandbox="allow-scripts"></iframe>`);
        const iframe = await page.$('iframe');
        await page.evaluate(source => { document.querySelector('iframe').srcdoc = source; }, html);
        const frame = await iframe.contentFrame();
        await frame.waitForSelector('#root p', { timeout: 15000 });
        assert.equal(await frame.$eval('#root p', el => el.textContent), 'Ready');
      } finally { await browser.close(); }
    }
  }
  await sql`UPDATE users SET is_platform_admin = true WHERE id = ${id}`;
  const adminList = await request('/admin/library/components?limit=1', 'GET', undefined, auth);
  assert.equal(adminList.status, 200);
  assert.equal((await adminList.json()).data.length, 1);
  assert.equal((await request(`/admin/library/components/${component.id}`, 'PATCH', { isPublic: true, featured: true }, auth)).status, 200);
  const embedList = await request('/admin/library/embeds', 'GET', undefined, auth);
  assert.equal(embedList.status, 200);
  const embed = createdEmbeds[0];
  assert.ok((await embedList.json()).data.some(row => row.id === embed.id));
  assert.equal((await request(`/admin/library/embeds/${embed.id}`, 'PATCH', { isActive: false }, auth)).status, 200);
  assert.equal((await request(`/embed/${embed.slug}`)).status, 404);
  assert.equal((await request(`/admin/library/embeds/${embed.id}`, 'DELETE', undefined, auth)).status, 200);
  const [audit] = await sql`SELECT count(*)::int AS count FROM admin_audit_log WHERE actor_id = ${id} AND action = 'library.embed.delete'`;
  assert.equal(audit.count, 1);
  console.log('Public library routing, authentication, and sandboxed embeds passed.');
} finally {
  if (created) await sql`DELETE FROM users WHERE id = ${id} AND email = ${email}`;
  await closeDb();
}
