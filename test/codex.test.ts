import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, vi } from 'vitest';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { codexPlatform, delegate } from '../src/worker.js';
import { listen } from '../src/http.js';
import { once } from 'node:events';
const entry = fileURLToPath(new URL('../dist/bin/sidekick.js', import.meta.url));

test('real Codex CLI routes the configured model to a mock Responses gateway', async ({
  onTestFinished,
}) => {
  const home = await mkdtemp(join(process.env.CONNECTOR_TEST_TEMP || tmpdir(), 'connector-codex-'));
  const calls: { url: string; model: string; stream: boolean; authorized: boolean }[] = [];
  let onWaiting: (() => void) | undefined;
  const server = createServer(async (request, reply) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    if (request.method !== 'POST' || request.url !== '/v1/responses') {
      reply.writeHead(404).end();
      return;
    }
    const body = JSON.parse(raw);
    const input = JSON.stringify(body.input);
    if (input.includes('FOLLOW_UP')) assert.match(input, /SESSION_CONTEXT_MARKER/);
    if (input.includes('FRESH_SESSION')) assert.doesNotMatch(input, /SESSION_CONTEXT_MARKER/);
    if (JSON.stringify(body.input).includes('FAIL_WORKER')) {
      reply.writeHead(400, { 'Content-Type': 'application/json' }).end('fixture-private-stderr');
      return;
    }
    if (JSON.stringify(body.input).includes('WAIT_WORKER')) {
      reply.writeHead(200, { 'Content-Type': 'text/event-stream' });
      reply.flushHeaders();
      onWaiting?.();
      return;
    }
    const finalText = JSON.stringify(body.input).includes('EMPTY_WORKER') ? '' : 'CONNECTOR_OK';
    calls.push({
      url: request.url,
      model: body.model,
      stream: body.stream,
      authorized: request.headers.authorization === 'Bearer test-only',
    });
    const message = {
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: finalText, annotations: [] }],
    };
    const events = [
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { ...message, status: 'in_progress', content: [] },
      },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: finalText },
      { type: 'response.output_item.done', output_index: 0, item: message },
      {
        type: 'response.completed',
        response: {
          id: 'resp_test',
          output: [message],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      },
    ];
    reply.writeHead(200, { 'Content-Type': 'text/event-stream' });
    reply.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    await rm(home, { recursive: true, force: true });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const model = 'fixture/coding-model';
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const endpoint = `http://127.0.0.1:${address.port}/v1`;
  await writeFile(
    join(home, 'config.toml'),
    `model_provider="fixture"\n[model_providers.fixture]\nname="fixture"\nbase_url="${endpoint}"\nenv_key="CONNECTOR_TEST_KEY"\nwire_api="responses"\nsupports_websockets=false\n`,
  );
  const env = {
    ...process.env,
    CODEX_HOME: home,
    CONNECTOR_TEST_KEY: 'test-only',
    SIDEKICK_MODELS: model,
  };
  const client = new Client({ name: 'independent-host', version: '1' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [entry, 'serve'], env }),
  );
  assert.deepEqual(
    (await client.listTools()).tools.map((tool) => tool.name),
    ['list_models', 'delegate_to_codex'],
  );
  assert.deepEqual(
    (await client.callTool({ name: 'list_models', arguments: {} })).structuredContent,
    { models: [model] },
  );
  assert.equal(
    (
      await client.callTool({
        name: 'delegate_to_codex',
        arguments: { model: 'disabled', task: 'Review' },
      })
    ).isError,
    true,
  );
  const reply = await client.callTool({
    name: 'delegate_to_codex',
    arguments: { model, task: 'Reply CONNECTOR_OK.' },
  });
  assert.equal(reply.isError, undefined, JSON.stringify(reply.content));
  const localSessionId = (reply.structuredContent as { sessionId: string }).sessionId;
  assert.match(localSessionId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(reply.structuredContent, {
    requestedModel: model,
    text: 'CONNECTOR_OK',
    sessionId: localSessionId,
  });
  await client.close();
  const run = promisify(execFile)(process.execPath, [entry, 'ask'], { env, timeout: 45000 });
  run.child.stdin?.end('Reply CONNECTOR_OK.');
  const { stdout } = await run;
  assert.match(stdout, /CONNECTOR_OK/);
  const token = 'fixture-mcp-token-12345678901234567890';
  const httpEnv: NodeJS.ProcessEnv = {
    ...env,
    HOST: '127.0.0.1',
    PORT: '0',
    SIDEKICK_HTTP_ENABLED: 'true',
    SIDEKICK_MCP_TOKEN: token,
    SIDEKICK_PROVIDER_URL: endpoint,
    SIDEKICK_PROVIDER_API_KEY: 'test-only',
  };
  delete httpEnv.SIDEKICK_CLI;
  delete httpEnv.SIDEKICK_OPENCODE_BIN;
  const provider = { provider: endpoint, key: 'test-only' };
  await assert.rejects(
    promisify(execFile)(process.execPath, [entry, 'serve-http'], {
      env: { ...httpEnv, SIDEKICK_HTTP_ENABLED: '' },
      timeout: 5000,
    }),
    /HTTP MCP is disabled/,
  );
  const harness = join(home, 'shutdown.mjs');
  await writeFile(
    harness,
    `process.on('message', () => { process.emit('SIGINT'); process.disconnect(); });`,
  );
  const runtimeFile = join(home, '.env');
  await writeFile(runtimeFile, 'SIDEKICK_PROVIDER_API_KEY=test-only\nSIDEKICK_MODELS=ignored\n', {
    mode: 0o600,
  });
  const fileEnv: NodeJS.ProcessEnv = { ...httpEnv, SIDEKICK_ENV_FILE: runtimeFile };
  delete fileEnv.SIDEKICK_PROVIDER_API_KEY;
  const http = fork(entry, ['serve-http'], {
    env: fileEnv,
    execArgv: ['--import', pathToFileURL(harness).href],
    silent: true,
  });
  onTestFinished(async () => {
    if (http.exitCode === null && http.signalCode === null) {
      const exited = once(http, 'exit');
      http.send('shutdown');
      await exited;
    }
  });
  let stderr = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('HTTP server did not start')), 5000);
    http.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`HTTP server exited: ${code}`));
    });
    http.stderr?.on('data', (chunk) => {
      stderr += chunk;
      const match = stderr.match(/listening on port (\d+)\r?\n/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });
  const url = new URL(`http://127.0.0.1:${port}/mcp`);
  const headers = { Authorization: `Bearer ${token}` };
  assert.equal((await fetch(new URL('/healthz', url))).status, 200);
  assert.equal(
    (await fetch(new URL('/unlisted-fixture-path?value=fixture-private-query', url))).status,
    404,
  );
  const dashboard = await fetch(new URL('/', url));
  assert.match(await dashboard.text(), /<h1>Model routes<\/h1>/);
  assert.ok(dashboard.headers.get('Content-Security-Policy')?.includes("script-src 'self'"));
  assert.equal((await fetch(new URL('/api/models', url))).status, 401);
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal(
    (await fetch(url, { method: 'POST', headers: { ...headers, Origin: 'https://example.com' } }))
      .status,
    403,
  );
  assert.equal(
    (
      await fetch(new URL('/api/delegate', url), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'FAIL_WORKER' }),
      })
    ).status,
    502,
  );
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { ...headers, Connection: 'close', 'Content-Type': 'application/json' },
        body: ' '.repeat(330 * 1024),
      })
    ).status,
    413,
  );

  const remote = new Client({ name: 'remote-host', version: '1' });
  await remote.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  onTestFinished(() => remote.close());
  assert.deepEqual(
    (await remote.callTool({ name: 'list_models', arguments: {} })).structuredContent,
    { models: [model] },
  );
  const dashboardResult = await fetch(new URL('/api/delegate', url), {
    method: 'POST',
    headers: { ...headers, Origin: `https://${url.host}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, task: 'Reply CONNECTOR_OK.' }),
  });
  assert.equal(dashboardResult.status, 200);
  const dashboardJson = (await dashboardResult.json()) as {
    requestedModel: string;
    text: string;
    sessionId?: string;
  };
  assert.equal(dashboardJson.requestedModel, model);
  assert.equal(dashboardJson.text, 'CONNECTOR_OK');
  assert.match(dashboardJson.sessionId ?? '', /^[a-f0-9-]{36}$/);
  const result = await remote.callTool({
    name: 'delegate_to_codex',
    arguments: { task: 'SESSION_CONTEXT_MARKER. Reply CONNECTOR_OK.' },
  });
  assert.equal(result.isError, undefined, JSON.stringify(result.content));
  const sessionId = (result.structuredContent as { sessionId: string }).sessionId;
  assert.match(sessionId, /^[a-f0-9-]{36}$/);
  const followUp = await remote.callTool({
    name: 'delegate_to_codex',
    arguments: { sessionId, task: 'FOLLOW_UP' },
  });
  assert.deepEqual(followUp.structuredContent, {
    requestedModel: model,
    text: 'CONNECTOR_OK',
    sessionId,
  });
  const fresh = await remote.callTool({
    name: 'delegate_to_codex',
    arguments: { task: 'FRESH_SESSION' },
  });
  assert.notEqual((fresh.structuredContent as { sessionId: string }).sessionId, sessionId);
  const failedResult = await remote.callTool({
    name: 'delegate_to_codex',
    arguments: { task: 'FAIL_WORKER' },
  });
  assert.equal(failedResult.isError, true);
  assert.match(JSON.stringify(failedResult.content), /CODEX_FAILED.*exitCode/);
  assert.doesNotMatch(JSON.stringify(failedResult), /fixture-private-stderr|test-only|FAIL_WORKER/);
  await vi.waitFor(() => {
    assert.match(stderr, /"event":"http_request","route":"other","status":404/);
    assert.match(stderr, /"event":"delegation","outcome":"completed"/);
    assert.match(stderr, /"event":"delegation","outcome":"failed","code":"CODEX_FAILED"/);
  });
  assert.doesNotMatch(stderr, /fixture-private-query|unlisted-fixture-path|CONNECTOR_OK|test-only/);
  assert.ok(!stderr.includes(token));
  assert.equal(calls.length, 6);
  assert.ok(
    calls.every(
      (call) =>
        call.url === '/v1/responses' && call.model === model && call.stream && call.authorized,
    ),
  );
  for (const [name, value] of Object.entries({ ...httpEnv, CODEX_HOME: home })) {
    vi.stubEnv(name, value);
  }
  assert.equal(codexPlatform('win32', 'x64').binary, 'codex.exe');
  assert.equal(codexPlatform('linux', 'arm64').binary, 'codex');
  assert.throws(() => codexPlatform('linux', 'wrong'), /Unsupported/);
  assert.throws(() => codexPlatform('wrong', 'x64'), /Unsupported/);
  await writeFile(
    join(home, 'config.toml'),
    `model="${model}"\nmodel_provider="fixture"\n[model_providers.fixture]\nname="fixture"\nbase_url="${endpoint}"\nenv_key="CONNECTOR_TEST_KEY"\nwire_api="responses"\n`,
  );
  assert.deepEqual(await delegate({ task: 'Reply CONNECTOR_OK.' }, undefined, undefined, []), {
    requestedModel: null,
    text: 'CONNECTOR_OK',
  });
  await assert.rejects(delegate({ task: 'EMPTY_WORKER' }, undefined, provider), /no final answer/);
  await assert.rejects(delegate({ task: 'FAIL_WORKER' }, undefined, provider), /Codex failed/);
  const wait = new Promise<void>((resolve) => {
    onWaiting = resolve;
  });
  const abort = new AbortController();
  const first = delegate({ task: 'WAIT_WORKER' }, abort.signal, provider);
  const second = delegate({ task: 'WAIT_WORKER' }, abort.signal, provider);
  const cancelled = Promise.all([
    assert.rejects(first, /cancelled/),
    assert.rejects(second, /cancelled/),
  ]);
  await assert.rejects(delegate({ task: 'busy' }, abort.signal, provider), /busy/);
  await wait;
  abort.abort();
  await cancelled;

  delete process.env.HOST;
  delete process.env.PORT;
  const local = await listen();
  await once(local, 'listening');
  const closed = once(local, 'close');
  process.emit('SIGINT');
  await closed;
});
