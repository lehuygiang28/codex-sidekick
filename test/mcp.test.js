const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const Module = require('node:module');
const { test } = require('node:test');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { startDelegationServer } = require('../dist/mcp');
const load = Module._load;
Module._load = function (name, ...args) {
  return name === 'vscode' ? {} : load.call(this, name, ...args);
};
let createDelegation;
try {
  ({ createDelegation } = require('../dist/router-ui'));
} finally {
  Module._load = load;
}

test('MCP exposes prompts, resources and tools and delegates to the exact saved target', { timeout: 10_000 }, async (t) => {
  const calls = [];
  const started = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const gateway = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ path: request.url, auth: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks)) });
    if (calls.at(-1).body.input[0].content[0].text === 'Wait for cancellation') {
      response.once('close', disconnected.resolve);
      started.resolve();
      return;
    }
    if (calls.at(-1).body.input[0].content[0].text === 'Fail upstream') {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end('data: {"type":"response.output_text.delta","delta":"REVIEW_OK"}\n\ndata: {"type":"response.completed","response":{"model":"fixture/resolved-gpt"}}\n\n');
  });
  t.after(() => { gateway.closeAllConnections(); gateway.close(); });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const connection = {
    endpoint: `http://127.0.0.1:${gateway.address().port}/v1`,
    routes: [{ alias: 'gpt-review', model: 'fixture/gpt' }, { alias: 'disabled-gpt', model: 'fixture/disabled', disabled: true }],
  };
  const state = { globalState: { get: () => connection }, secrets: { get: async () => 'upstream-test-key' } };
  const bridge = await startDelegationServer(createDelegation(state));
  t.after(bridge.dispose);
  const { url } = bridge.config;
  assert.equal((await fetch(new URL('/mcp', url), { method: 'POST' })).status, 404);
  assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'https://example.com' } })).status, 403);

  const client = new Client({ name: 'connector-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  t.after(() => client.close());
  const call = (name, args) => client.callTool({ name, arguments: args });
  const payload = ({ content, structuredContent }) => {
    assert.deepEqual(structuredContent, JSON.parse(content[0].text));
    return structuredContent;
  };
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), ['list_routes', 'delegate_to_gpt']);
  const { resources } = await client.listResources();
  assert.deepEqual(resources.map(({ uri }) => uri), ['ccc://routes/enabled']);
  const readRoutes = async () => JSON.parse((await client.readResource({ uri: resources[0].uri })).contents[0].text);
  assert.deepEqual(payload(await call('list_routes')), { paused: false, routes: [{ alias: 'gpt-review', model: 'fixture/gpt' }] });
  assert.deepEqual(await readRoutes(), payload(await call('list_routes')));
  assert.deepEqual((await client.listPrompts()).prompts.map(({ name }) => name), ['ccc-delegate']);
  const prompt = await client.getPrompt({ name: 'ccc-delegate', arguments: { task: 'Review this', route: 'gpt-review' } });
  assert.match(prompt.messages[0].content.text, /list_routes[\s\S]*delegate_to_gpt[\s\S]*Review this[\s\S]*gpt-review/);
  assert.equal(calls.length, 0);
  assert.deepEqual(payload(await call('delegate_to_gpt', { route: 'gpt-review', task: 'Review this', context: 'Fixture diff' })), {
    alias: 'gpt-review', requestedModel: 'fixture/gpt', reportedModel: 'fixture/resolved-gpt', text: 'REVIEW_OK',
  });
  assert.equal(calls[0].path, '/v1/responses');
  assert.equal(calls[0].auth, 'Bearer upstream-test-key');
  assert.equal(calls[0].body.model, 'fixture/gpt');
  assert.equal(calls[0].body.input[0].content[0].text, 'Task:\nReview this\n\nContext:\nFixture diff');
  assert.equal((await call('delegate_to_gpt', { route: 'disabled-gpt', task: 'Must not run' })).isError, true);
  assert.equal((await call('delegate_to_gpt', { route: 'unknown', task: 'Must not run' })).isError, true);
  assert.equal((await call('delegate_to_gpt', { route: 'gpt-review', task: '   ' })).isError, true);
  connection.paused = true;
  assert.deepEqual(payload(await call('list_routes')), { paused: true, routes: [] });
  assert.deepEqual(await readRoutes(), { paused: true, routes: [] });
  assert.equal((await call('delegate_to_gpt', { route: 'gpt-review', task: 'Must not run' })).isError, true);
  assert.equal(calls.length, 1);
  connection.paused = false;
  const error = await call('delegate_to_gpt', { route: 'gpt-review', task: 'Fail upstream' });
  assert.equal(error.isError, true);
  assert.match(error.content[0].text, /HTTP 503/);

  const controller = new AbortController();
  const pending = client.callTool({ name: 'delegate_to_gpt', arguments: { route: 'gpt-review', task: 'Wait for cancellation' } }, undefined, { signal: controller.signal });
  const rejected = assert.rejects(pending);
  await started.promise;
  controller.abort();
  await rejected;
  await disconnected.promise;
});
