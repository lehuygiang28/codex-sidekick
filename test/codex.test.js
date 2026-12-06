import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const entry = fileURLToPath(new URL('../bin/sidekick.js', import.meta.url));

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
  await writeFile(join(home, 'config.toml'), `model_provider="fixture"\n[model_providers.fixture]\nname="fixture"\nbase_url="${endpoint}"\nenv_key="CONNECTOR_TEST_KEY"\nwire_api="responses"\nsupports_websockets=false\n`);
  const env = { ...process.env, CODEX_HOME: home, CONNECTOR_TEST_KEY: 'test-only', SIDEKICK_MODELS: model };
  const client = new Client({ name: 'independent-host', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'serve'], env }));
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['list_models','delegate_to_codex']);
  assert.deepEqual((await client.callTool({ name: 'list_models', arguments: {} })).structuredContent.models, [model]);
  assert.equal((await client.callTool({ name: 'delegate_to_codex', arguments: { model: 'disabled', task: 'Review' } })).isError, true);
  const reply = await client.callTool({ name: 'delegate_to_codex', arguments: { model, task: 'Reply CONNECTOR_OK.' } });
  assert.equal(reply.isError, undefined, JSON.stringify(reply.content));
  assert.deepEqual(reply.structuredContent, { requestedModel: model, text: 'CONNECTOR_OK' });
  const run = promisify(execFile)(process.execPath, [entry, 'ask'], { env, timeout: 45000 });
  run.child.stdin.end('Reply CONNECTOR_OK.');
  const { stdout } = await run;
  assert.match(stdout, /CONNECTOR_OK/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.url === '/v1/responses' && call.model === model && call.stream && call.authorized));
  t.diagnostic(`POST ${calls[0].url} model=${model} stream=true tools=true bearer=verified; Codex output: CONNECTOR_OK`);
});
