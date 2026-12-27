import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Run inside the isolated API container, once before and once after recreation.
const phase = process.argv[2];
const id = process.env.ORBIN_SESSION_TEST_ID;
assert.ok(phase === 'create' || phase === 'resume');
assert.match(id ?? '', /^[a-f0-9-]{36}$/);
if (process.env.ORBIN_SESSION_TEST_HOME) {
  assert.match(process.env.ORBIN_SESSION_TEST_HOME, /^\/tmp\/orbin-sdk-qa-[a-f0-9-]{36}$/);
  await mkdir(process.env.ORBIN_SESSION_TEST_HOME, { recursive: true, mode: 0o700 });
}
const require = createRequire('/app/services/api/package.json');
const { CopilotClient, approveAll } = await import(pathToFileURL(require.resolve('@github/copilot-sdk')).href);
const marker = `ORBIN_SESSION_TEST_${id}`;
let sawRequest = false;
let sawHistory = false;
const server = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'orbin-test-model', object: 'model' }] }));
    return;
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  const input = JSON.parse(body);
  sawRequest = true;
  if (phase === 'resume') {
    sawHistory ||= JSON.stringify(input.messages ?? []).includes(marker);
  }
  const content = phase === 'create' ? 'Acknowledged.' : 'Continued.';
  const base = { id: 'chatcmpl-orbin-test', created: 1, model: 'orbin-test-model' };
  if (input.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const send = (delta, finish_reason) => res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    send({ role: 'assistant', content }, null);
    send({}, 'stop');
    res.end('data: [DONE]\n\n');
  } else {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const provider = { type: 'openai', wireApi: 'completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'local-test' };
const config = { model: 'orbin-test-model', provider, onPermissionRequest: approveAll, streaming: true,
  ...(process.env.ORBIN_SESSION_TEST_HOME ? { configDir: process.env.ORBIN_SESSION_TEST_HOME } : {}) };
const client = new CopilotClient();
let session;
try {
  await client.start();
  session = phase === 'create'
    ? await client.createSession({ ...config, sessionId: id })
    : await client.resumeSession(id, config);
  const response = await session.sendAndWait({ prompt: phase === 'create' ? `Remember ${marker}` : 'Continue the previous turn.' }, 60000);
  assert.ok(response?.data?.content, 'The test provider must return an assistant message');
  assert.ok(sawRequest, 'The local test provider must receive a request');
  if (phase === 'resume') {
    assert.ok(sawHistory, 'The resumed provider request must include the previous turn');
    await session.disconnect();
    session = undefined;
    await client.deleteSession(id);
  }
  console.log(`Copilot session ${phase} passed`);
} finally {
  await session?.disconnect().catch(() => {});
  await client.stop().catch(() => {});
  await new Promise(resolve => server.close(resolve));
}
