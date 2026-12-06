import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import edge from '../src/edge.js';

test('edge MCP advertises 9router presets and delegates through Responses', async ({
  onTestFinished,
}) => {
  const token = 'fixture-mcp-token-12345678901234567890';
  const env = {
    SIDEKICK_HTTP_ENABLED: 'true',
    SIDEKICK_MCP_TOKEN: token,
    SIDEKICK_PROVIDER_URL: 'https://gateway.example/v1',
    SIDEKICK_PROVIDER_API_KEY: 'test-only',
  };
  const endpoint = new URL('https://sidekick.example/mcp');
  const upstream = vi.fn(async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://gateway.example/v1/responses');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test-only');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(String(init.body)), {
      model: 'cx/gpt-6.2-astra',
      input: 'Reply OK.',
      stream: false,
      store: false,
      max_output_tokens: 8192,
    });
    return Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }],
    });
  });
  vi.stubGlobal('fetch', upstream);
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: (request, init) => Promise.resolve(edge.fetch(new Request(request, init), env)),
  });
  const client = new Client({ name: 'edge-test', version: '1' });
  onTestFinished(() => client.close());
  assert.equal((await edge.fetch(new Request(endpoint), {})).status, 503);
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map(({ name, outputSchema }) => [name, outputSchema?.required]),
    [
      ['list_models', ['models']],
      ['delegate_to_codex', ['requestedModel', 'text']],
    ],
  );
  assert.deepEqual(
    (await client.callTool({ name: 'list_models', arguments: {} })).structuredContent,
    {
      models: [
        'cx/gpt-6.2-astra',
        'cx/gpt-6.2-sol',
        'cx/gpt-6.1-sol',
        'cx/gpt-5.6-sol',
        'cx/gpt-5.6-terra',
        'cx/gpt-5.6-luna',
      ],
    },
  );
  for (const authorization of [undefined, 'Bearer wrong-token']) {
    const denied = await edge.fetch(
      new Request(endpoint, {
        method: 'POST',
        headers: authorization ? { Authorization: authorization } : {},
      }),
      env,
    );
    assert.ok(denied.status === 401 || denied.status === 403);
    assert.doesNotMatch(await denied.text(), /MODEL_NOT_ENABLED|PROVIDER_RATE_LIMITED/);
  }
  const disabled = await client.callTool({
    name: 'delegate_to_codex',
    arguments: { model: 'outside-allowlist', task: 'Reply OK.' },
  });
  assert.equal(disabled.isError, true);
  assert.match(JSON.stringify(disabled.content), /MODEL_NOT_ENABLED.*list_models/);
  const invalid = await client.callTool({
    name: 'delegate_to_codex',
    arguments: { task: '   ' },
  });
  assert.equal(invalid.isError, true);
  assert.match(JSON.stringify(invalid.content), /task/);
  const reply = await client.callTool({
    name: 'delegate_to_codex',
    arguments: { task: 'Reply OK.' },
  });
  assert.deepEqual(reply.structuredContent, { requestedModel: 'cx/gpt-6.2-astra', text: 'OK' });
  assert.deepEqual(reply.content, [
    { type: 'text', text: JSON.stringify(reply.structuredContent) },
  ]);
  assert.equal(upstream.mock.calls.length, 1);
  const unsupported = await client.callTool({
    name: 'delegate_to_codex',
    arguments: { task: 'Example', sessionId: 'a72b33dd-3f92-4821-b57b-01ea6074d855' },
  });
  assert.equal(unsupported.isError, true);
  assert.match(JSON.stringify(unsupported.content), /SESSIONS_UNSUPPORTED/);
  assert.equal(upstream.mock.calls.length, 1);
  upstream.mockRejectedValueOnce(new Error('sensitive provider diagnostic'));
  const failure = await client.callTool({
    name: 'delegate_to_codex',
    arguments: { task: 'Example' },
  });
  assert.equal(failure.isError, true);
  assert.doesNotMatch(JSON.stringify(failure), /sensitive provider diagnostic/);
  assert.match(JSON.stringify(failure.content), /PROVIDER_UNREACHABLE/);

  upstream.mockResolvedValueOnce(new Response('sensitive provider body', { status: 429 }));
  const limited = await client.callTool({
    name: 'delegate_to_codex',
    arguments: { task: 'Example' },
  });
  assert.equal(limited.isError, true);
  assert.equal(limited.structuredContent, undefined);
  assert.match(JSON.stringify(limited.content), /PROVIDER_RATE_LIMITED.*429/);
  assert.doesNotMatch(JSON.stringify(limited), /sensitive provider body/);
});
