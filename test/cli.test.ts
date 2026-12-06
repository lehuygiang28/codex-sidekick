import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const entry = fileURLToPath(new URL('../dist/bin/sidekick.js', import.meta.url));
const run = (args: string[]) =>
  promisify(execFile)(process.execPath, [entry, ...args], {
    env: { ...process.env, SIDEKICK_MODELS: 'x,y' },
    timeout: 6000,
  });

test('CLI help, model listing and usage failures', async () => {
  for (const args of [[], ['--help'], ['-h']])
    assert.match((await run(args)).stdout, /Start the HTTP MCP server/);
  assert.deepEqual(JSON.parse((await run(['models'])).stdout), { models: ['x', 'y'] });
  for (const args of [
    ['serve', 'extra'],
    ['serve-http', 'extra'],
    ['models', 'extra'],
    ['ask', 'x', 'y'],
    ['--help', 'extra'],
    ['bad'],
  ]) {
    await assert.rejects(run(args), /Unknown arguments/);
  }
  const oversized = run(['ask']);
  oversized.child.stdin!.end('x'.repeat(200000));
  await assert.rejects(oversized, /Task exceeds input limit/);
});
