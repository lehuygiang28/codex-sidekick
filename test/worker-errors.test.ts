import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test, vi } from 'vitest';
import { delegate } from '../src/worker.js';

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  return { ...original, execFile: Object.assign(vi.fn(), { [promisify.custom]: vi.fn() }) };
});

test('Codex classifies cancellation, timeout and output overflow without exposing subprocess data', async () => {
  const run = vi.mocked(promisify(execFile));
  const task = { task: 'Example' };
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(delegate(task, cancelled.signal), { code: 'CANCELLED' });
  assert.equal(run.mock.calls.length, 0);

  const deadline = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  const stdin = Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() });
  const fail = (code: string) =>
    Object.assign(Promise.reject(Object.assign(new Error('private subprocess output'), { code })), {
      child: { stdin },
    }) as unknown as ReturnType<typeof run>;

  run.mockImplementationOnce(() => fail('ERR_CHILD_PROCESS_STDIO_MAXBUFFER'));
  await assert.rejects(delegate(task), { code: 'OUTPUT_LIMIT' });
  run.mockImplementationOnce(() => fail('ENOENT'));
  await assert.rejects(delegate(task), { code: 'CODEX_FAILED' });
  run.mockImplementationOnce(() => {
    deadline.abort();
    return fail('ABORT_ERR');
  });
  await assert.rejects(delegate(task), { code: 'TIMEOUT' });
});
