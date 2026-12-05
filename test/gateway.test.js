const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const test = require('node:test');
const { baseUrl, codexConfig, testGateway, OPENROUTER_CURSOR, OPENROUTER_CODEX } = require('../dist/test/gateway');
const { parseLocalModels, routeAlias, matchingTargets } = require('../dist/test/cursor-models');

test('local model list accepts picker names or IDs without a Cursor request and suggests exact normalized matches', () => {
  const models = parseLocalModels('GPT-5.6 Sol, gpt-5.6 sol\nComposer 2.5');
  assert.deepEqual(models.map(({ label }) => label), ['GPT-5.6 Sol', 'Composer 2.5']);
  assert.equal(routeAlias(models[0].id), 'router-gpt-5-6-sol');
  assert.deepEqual(matchingTargets(models[0], ['cx/gpt-5.6-terra', 'cx/gpt-5.6-sol', 'gpt-5.6-sol-fast']), ['cx/gpt-5.6-sol']);
  const [nested, combo] = parseLocalModels('team/openai/gpt-review, review-combo');
  assert.deepEqual(matchingTargets(nested, ['openai/gpt-review', 'team/openai/gpt-review']), ['team/openai/gpt-review']);
  assert.deepEqual(matchingTargets(combo, ['openai/review-combo', 'review-combo']), ['review-combo', 'openai/review-combo']);
});

test('separate Cursor and Codex URLs and reject unsafe base URLs', () => {
  assert.notEqual(OPENROUTER_CURSOR, OPENROUTER_CODEX);
  assert.equal(baseUrl('http://127.0.0.1:8080/v1/'), 'http://127.0.0.1:8080/v1');
  assert.throws(() => baseUrl('https://localhost/v1', true), /reachable HTTPS/);
  for (const bad of ['https://user:pass@example.com/v1', 'http://example.com/v1', 'https://example.com/v1/responses', 'https://example.com/v1?']) {
    assert.throws(() => baseUrl(bad));
  }
  const config = codexConfig({ endpoint: OPENROUTER_CODEX, model: 'org/example', envKey: 'OPENROUTER_API_KEY' });
  assert.match(config, /^model = "org\/example"/);
  assert.match(config, /wire_api = "responses"/);
  assert.match(config, /env_key = "OPENROUTER_API_KEY"/);
});

test('stream probes distinguish Responses, Cursor adapter, and Chat Completions and require completion', async (t) => {
  const calls = [];
  const server = createServer(async (request, reply) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    calls.push({ url: request.url, method: request.method, auth: request.headers.authorization, body });
    if (body.model === 'unauthorized') {
      reply.writeHead(401).end();
      return;
    }
    reply.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    if (request.url.endsWith('/responses')) {
      reply.write('data: {"type":"response.output_text.');
      reply.write('delta","delta":"OK"}\r\n\r\n');
      reply.end(body.model === 'truncated' ? '' : 'data: {"type":"response.completed"}\r\n\r\n');
    } else {
      reply.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  await testGateway({ endpoint: `${endpoint}/v1`, model: 'sample', protocol: 'responses', apiKey: 'test-only' });
  await testGateway({ endpoint: `${endpoint}/cursor/v1`, model: 'sample', protocol: 'cursor' });
  await testGateway({ endpoint: `${endpoint}/v1`, model: 'sample', protocol: 'chat' });
  await assert.rejects(testGateway({ endpoint, model: 'truncated', protocol: 'responses' }), /stream ended/);
  await assert.rejects(testGateway({ endpoint, model: 'unauthorized', protocol: 'chat' }), /HTTP 401/);
  assert.deepEqual(calls.slice(0, 3).map(({ url, method, auth, body }) => [url, method, auth, Boolean(body.input), Boolean(body.messages)]), [
    ['/v1/responses', 'POST', 'Bearer test-only', true, false],
    ['/cursor/v1/chat/completions', 'POST', undefined, true, false],
    ['/v1/chat/completions', 'POST', undefined, false, true],
  ]);
});
