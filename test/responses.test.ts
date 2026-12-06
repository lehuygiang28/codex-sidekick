import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { config } from '../src/config.js';
import { responsesDelegate } from '../src/responses.js';

test('Responses rejects invalid or oversized output and releases capacity after failures', async () => {
  const delegate = responsesDelegate({
    ...config({}, true),
    provider: 'https://router.example/v1',
  });
  const input = { task: 'Example' };
  const signal = new AbortController().signal;
  let response = () => new Response('', { status: 429 });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => response()),
  );
  await assert.rejects(delegate(input, signal), /rejected/);
  response = () => new Response(null);
  await assert.rejects(delegate(input, signal), /rejected/);
  response = () => new Response(' '.repeat(1024 * 1024 + 1));
  await assert.rejects(delegate(input, signal), /size limit/);
  response = () => Response.json({ status: 'incomplete' });
  await assert.rejects(delegate(input, signal), /did not complete/);
  for (const output of [
    undefined,
    [{ type: 'message' }],
    [{ type: 'reasoning' }],
    [{ type: 'message', content: [{ type: 'other' }, { type: 'output_text', text: false }] }],
  ]) {
    response = () => Response.json({ output });
    await assert.rejects(delegate(input, signal), /no final answer/);
  }
  response = () =>
    Response.json({
      output: [{ type: 'message', content: [{ type: 'output_text', text: ' Ready ' }] }],
    });
  const first = delegate(input, signal);
  const second = delegate(input, signal);
  await assert.rejects(delegate(input, signal), /busy/);
  assert.deepEqual(await first, { requestedModel: 'cx/gpt-6.2-astra', text: 'Ready' });
  await second;
  const empty = responsesDelegate({ ...config({}, true), models: [] });
  assert.deepEqual(await empty(input, signal), { requestedModel: null, text: 'Ready' });
});
