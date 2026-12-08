import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createApp } from '../src/app.js';
import { config, parseModels, selectModel } from '../src/config.js';
import edge from '../src/edge.js';

test('dashboard and health HEAD requests preserve GET status and headers without a body', async () => {
  const app = createApp(config({}, true), async ({ task }) => ({
    requestedModel: null,
    text: task,
  }));
  for (const path of ['/', '/healthz', '/dashboard.css', '/dashboard.js']) {
    const get = await app.request(path);
    const head = await app.request(path, { method: 'HEAD' });
    assert.equal(get.status, 200);
    assert.equal(head.status, get.status);
    assert.deepEqual([...head.headers], [...get.headers]);
    assert.equal(head.body, null);
  }
});

const token = 'fixture-mcp-token-12345678901234567890';
const env = {
  SIDEKICK_HTTP_ENABLED: 'true',
  SIDEKICK_MCP_TOKEN: token,
  SIDEKICK_PROVIDER_API_KEY: 'fixture-key',
  SIDEKICK_PROVIDER_URL: 'https://example.test/v1',
};

test('configuration rejects incomplete and unsafe online settings', async () => {
  for (const override of [
    { SIDEKICK_MCP_TOKEN: '' },
    { SIDEKICK_PROVIDER_API_KEY: '' },
    { SIDEKICK_PROVIDER_API_KEY: token },
    { SIDEKICK_PROVIDER_API_KEY: ` ${token} ` },
    { SIDEKICK_PROVIDER_URL: '' },
    { SIDEKICK_PROVIDER_URL: 'http://example.test/v1' },
    { SIDEKICK_PROVIDER_URL: 'ftp://example.test/v1' },
    { SIDEKICK_PROVIDER_URL: 'https://name:pass@example.test' },
    { SIDEKICK_PROVIDER_URL: 'https://example.test/?a=b' },
    { SIDEKICK_PROVIDER_URL: 'https://:pass@example.test' },
    { SIDEKICK_PROVIDER_URL: 'https://example.test/#x' },
    { SIDEKICK_MODELS: ' ' },
  ])
    assert.throws(() => config({ ...env, ...override }, true));
  assert.throws(() => config({ ...env, SIDEKICK_PROVIDER_URL: 'ftp://example.test/v1' }, false));
  const internal = { ...env, SIDEKICK_PROVIDER_URL: 'http://router:20128/v1' };
  assert.throws(() => config(internal, false), /HTTPS/);
  const optedIn = { ...internal, SIDEKICK_ALLOW_INSECURE_PROVIDER_HTTP: 'true' };
  assert.equal(config(optedIn, false).provider, internal.SIDEKICK_PROVIDER_URL);
  assert.throws(() => config(optedIn, true), /HTTPS/);
  assert.equal(
    (
      await edge.fetch(new Request('https://sidekick.test'), {
        ...env,
        SIDEKICK_MCP_TOKEN: 'short',
      })
    ).status,
    503,
  );
  assert.deepEqual(parseModels(undefined), []);
  assert.deepEqual(parseModels(' a, a, b , '), ['a', 'b']);
  assert.throws(() => parseModels('a model'));
  assert.equal(selectModel({ task: 'x', model: 'b' }, ['a', 'b']), 'b');
  assert.equal(config(env, false).cli, 'codex');
  assert.equal(config(env, false).mode, 'Codex CLI');
  assert.equal(config({ ...env, SIDEKICK_CLI: 'opencode' }, false).mode, 'OpenCode CLI');
  assert.equal(config({ ...env, SIDEKICK_CLI: 'opencode' }, true).mode, 'Responses API');
  assert.throws(() => config({ ...env, SIDEKICK_CLI: 'curl' }, false), /SIDEKICK_CLI/);
});

test('remote routes enforce method, format, authentication, origin and validation', async () => {
  const app = createApp(
    config({ ...env, SIDEKICK_MODELS: 'custom,cx/gpt-6.2-astra' }, false),
    async () => {
      throw new Error('fixture');
    },
  );
  const auth = { Authorization: `Bearer ${token}` };
  const request = (
    path: string,
    method = 'GET',
    body?: string,
    headers: Record<string, string> = {},
  ) => app.request(path, { method, body, headers: { ...auth, ...headers } });
  assert.equal((await request('/dashboard.css')).status, 200);
  assert.equal((await request('/dashboard.js')).status, 200);
  assert.equal((await request('/mcp')).status, 405);
  assert.equal((await request('/mcp', 'POST')).status, 415);
  assert.equal((await request('/mcp', 'POST', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  const json = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  assert.equal((await request('/mcp', 'POST', '{', json)).status, 400);
  assert.equal((await request('/mcp', 'POST', 'null', json)).status, 400);
  const toolFailure = await request(
    '/mcp',
    'POST',
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'delegate_to_codex', arguments: { task: 'Try this' } },
    }),
    json,
  );
  assert.equal(toolFailure.status, 200);
  const failure = await toolFailure.json();
  assert.equal(failure.result.isError, true);
  assert.equal(JSON.parse(failure.result.content[0].text).code, 'INTERNAL_ERROR');
  assert.doesNotMatch(JSON.stringify(failure), /fixture|Try this/);
  assert.equal(
    (await request('/api/models', 'GET', undefined, { Origin: 'https://other.test' })).status,
    403,
  );
  assert.equal(
    (await request('/api/models', 'GET', undefined, { Origin: 'ftp://localhost' })).status,
    403,
  );
  assert.deepEqual(
    await (await request('/api/models', 'GET', undefined, { Origin: 'http://localhost' })).json(),
    {
      models: [
        { id: 'custom', name: 'custom' },
        { id: 'cx/gpt-6.2-astra', name: 'GPT-6.2 Astra' },
      ],
    },
  );
  assert.equal((await request('/api/delegate', 'POST', '{}', json)).status, 400);
  assert.equal((await request('/api/delegate', 'POST', '{"task":"Try this"}', json)).status, 502);
  const success = createApp(config(env, false), async ({ task }) => ({
    requestedModel: null,
    text: task,
  }));
  assert.deepEqual(
    await (
      await success.request('/api/delegate', {
        method: 'POST',
        headers: { ...auth, ...json },
        body: '{"task":"Try this"}',
      })
    ).json(),
    { requestedModel: null, text: 'Try this' },
  );
  const disabled = createApp(config({}, true), async () => {
    throw new Error('unexpected');
  });
  assert.match(await (await disabled.request('/')).text(), /Remote delegation is disabled/);
  assert.equal((await disabled.request('/api/models')).status, 503);
});
