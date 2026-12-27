import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { sql, closeDb } from '/app/services/api/src/db/index.ts';
import { signAccessToken } from '/app/services/api/src/lib/jwt.ts';
import { getProjectPath } from '/app/services/api/src/ai/project-files.ts';

const user = randomUUID(), workspace = randomUUID();
const email = `orbin-navigation-check-${user}@example.invalid`;
const base = 'http://127.0.0.1:4000';
let project, token, created = false;
async function request(path, method = 'GET', body, timeout = 30000) {
  return fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`,
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeout) });
}

try {
  await sql.begin(async q => {
    await q`INSERT INTO users(id, email, display_name, approval_status) VALUES (${user}, ${email}, 'Orbin navigation check', 'approved')`;
    await q`INSERT INTO workspaces(id, name, slug, owner_id, plan) VALUES (${workspace}, 'Orbin navigation check', ${'navigation-check-' + workspace}, ${user}, 'free')`;
    await q`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES (${workspace}, ${user}, 'owner')`;
  });
  created = true;
  token = await signAccessToken(user, email);
  const response = await request('/projects', 'POST', { name: 'Navigation regression fixture', workspaceId: workspace, frameworkId: 'vite-js' });
  assert.equal(response.status, 201, await response.clone().text());
  project = (await response.json()).data.id;
  assert.match(project, /^[0-9a-f-]{36}$/i);
  const files = {
    'package.json': JSON.stringify({ name: 'navigation-check', private: true, type: 'module', scripts: { dev: 'vite', build: 'vite build' }, devDependencies: { vite: '^6.0.0' } }),
    'vite.config.ts': 'export default {};',
    'index.html': '<!doctype html><html><head><title>Navigation fixture</title></head><body><div id="root"></div><script type="module" src="/src.js"></script></body></html>',
    'src.js': `const root = document.querySelector('#root');
      function render() {
        const path = location.pathname;
        const title = path.endsWith('/help') ? 'Help page' : path.endsWith('/settings') ? 'Settings page' : 'Home page';
        root.innerHTML = '<nav><a href="/help?source=nav#details">Help</a><a href="#section">Section</a><a href="https://example.org/">External</a></nav><main>' + title + '</main><button>Settings</button>';
        root.querySelector('button').onclick = () => { history.pushState({}, '', '/settings?source=nav#details'); render(); };
      }
      addEventListener('popstate', render);
      render();`,
  };
  await sql.begin(async q => {
    await q`UPDATE projects SET template_id = NULL WHERE id = ${project}`;
    for (const [path, content] of Object.entries(files)) {
      await q`INSERT INTO project_files(project_id, file_path, content) VALUES (${project}, ${path}, ${content})`;
    }
  });
  const scaffold = await request(`/projects/${project}/scaffold`, 'POST', {}, 360000);
  assert.ok(scaffold.ok, `Scaffold returned ${scaffold.status}`);
  const require = createRequire('/app/services/api/package.json');
  const browser = await require('puppeteer').launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium',
    headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage();
    const home = `${base}/preview/${project}/`;
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await page.setViewport({ width, height });
      const loaded = await page.goto(home, { waitUntil: 'networkidle2', timeout: 60000 });
      assert.ok(loaded?.ok());
      await page.waitForSelector('nav a');
      assert.equal(await page.$eval('nav a', a => a.getAttribute('href')), `/preview/${project}/help?source=nav#details`);
      assert.equal(await page.$eval('nav a:nth-child(2)', a => a.getAttribute('href')), '#section');
      assert.equal(await page.$eval('nav a:nth-child(3)', a => a.getAttribute('href')), 'https://example.org/');
      await page.click('nav a');
      await page.waitForFunction(() => document.querySelector('main')?.textContent === 'Help page');
      assert.equal(new URL(page.url()).pathname, `/preview/${project}/help`);
      await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
      await page.waitForFunction(() => document.querySelector('main')?.textContent === 'Help page');
      await page.click('button');
      await page.waitForFunction(() => document.querySelector('main')?.textContent === 'Settings page');
      assert.equal(new URL(page.url()).pathname, `/preview/${project}/settings`);
      await page.goBack({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelector('main')?.textContent === 'Help page');
    }
  } finally { await browser.close(); }
  console.log('Desktop and mobile preview navigation, history and reload passed.');
} finally {
  if (project && /^[0-9a-f-]{36}$/i.test(project) && token) {
    await request(`/projects/${project}/dev-server/stop`, 'POST').catch(() => {});
    await request(`/projects/${project}`, 'DELETE').catch(() => {});
    const dir = getProjectPath(project);
    assert.equal(basename(resolve(dir)), project);
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  if (created) {
    await sql`DELETE FROM workspaces WHERE id = ${workspace} AND owner_id = ${user}`;
    await sql`DELETE FROM users WHERE id = ${user} AND email = ${email}`;
  }
  await closeDb();
}
