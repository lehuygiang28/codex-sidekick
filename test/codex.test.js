const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { codexConfig } = require('../dist/test/gateway');

test('real Codex CLI routes the configured model to a mock Responses gateway', async (t) => {
  const home = await mkdtemp(join(process.env.CONNECTOR_TEST_TEMP || tmpdir(), 'connector-codex-'));
  const calls = [];
  const server = createServer(async (request, reply) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    if (request.method !== 'POST' || request.url !== '/v1/responses') {
      reply.writeHead(404).end();
      return;
    }
    const body = JSON.parse(raw);
    calls.push({ url: request.url, model: body.model, stream: body.stream, hasTools: body.tools?.length > 0, authorized: request.headers.authorization === 'Bearer test-only' });
    const message = { id: 'msg_test', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'CONNECTOR_OK', annotations: [] }] };
    const events = [
      { type: 'response.output_item.added', output_index: 0, item: { ...message, status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'CONNECTOR_OK' },
      { type: 'response.output_item.done', output_index: 0, item: message },
      { type: 'response.completed', response: { id: 'resp_test', output: [message], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
    ];
    reply.writeHead(200, { 'Content-Type': 'text/event-stream' });
    reply.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(home, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const model = 'fixture/coding-model';
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
  await writeFile(join(home, 'config.toml'), codexConfig({ endpoint, model, envKey: 'CONNECTOR_TEST_KEY' }));
  const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '-c', 'web_search="disabled"', 'Reply CONNECTOR_OK.'];
  const windows = process.platform === 'win32';
  const run = promisify(execFile)(windows ? 'cmd.exe' : 'codex', windows ? ['/d', '/c', 'codex', ...args] : args, {
    env: { ...process.env, CODEX_HOME: home, CONNECTOR_TEST_KEY: 'test-only' },
    timeout: 45_000,
  });
  run.child.stdin.end();
  const { stdout } = await run;
  assert.match(stdout, /CONNECTOR_OK/);
  assert.deepEqual(calls, [{ url: '/v1/responses', model, stream: true, hasTools: true, authorized: true }]);
  t.diagnostic(`POST ${calls[0].url} model=${model} stream=true tools=true bearer=verified; Codex output: CONNECTOR_OK`);
});
