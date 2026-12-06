import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { test, vi } from 'vitest';
import { delegate } from '../src/worker.js';
import { sessionDelegate } from '../src/codex-sessions.js';

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  return { ...original, execFile: Object.assign(vi.fn(), { [promisify.custom]: vi.fn() }) };
});

test('session lifecycle expires idle sessions, bounds history and serializes turns', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const shutdown = new AbortController();
  const signal = new AbortController().signal;
  const run = vi.mocked(promisify(execFile));
  let pause: Promise<void> | undefined;
  let started: (() => void) | undefined;
  let failTurn = false;
  run.mockImplementation((_binary, args) => {
    const argv = args as string[];
    const output = argv[argv.indexOf('--output-last-message') + 1];
    const threadId = randomUUID();
    const work = async () => {
      started?.();
      await pause;
      if (failTurn) throw new Error('worker error');
      await writeFile(output, 'OK');
      return { stdout: `{"type":"thread.started","thread_id":"${threadId}"}\n`, stderr: '' };
    };
    const stdin = Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() });
    return Object.assign(work(), { child: { stdin } }) as unknown as ReturnType<typeof run>;
  });
  const call = sessionDelegate(shutdown.signal, undefined, ['custom', 'other']);
  try {
    const { sessionId } = await call({ task: 'Start' }, signal);
    await assert.rejects(call({ sessionId, task: 'Next', model: 'other' }, signal), {
      code: 'SESSION_MODEL_MISMATCH',
    });
    let finish!: () => void;
    pause = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const next = call({ sessionId, task: 'Next' }, signal);
    await running;
    started = undefined;
    await assert.rejects(call({ sessionId, task: 'Concurrent' }, signal), { code: 'SESSION_BUSY' });
    pause = undefined;
    const oldestIdle = await call({ task: 'Oldest idle session' }, signal);
    for (let index = 0; index < 98; index++) {
      await call({ task: 'New' }, signal);
    }
    await assert.rejects(
      call({ sessionId: oldestIdle.sessionId, task: 'Still present', model: 'other' }, signal),
      {
        code: 'SESSION_MODEL_MISMATCH',
      },
    );
    await call({ task: 'New session over capacity' }, signal);
    await assert.rejects(call({ sessionId: oldestIdle.sessionId, task: 'Evicted' }, signal), {
      code: 'SESSION_NOT_FOUND',
    });
    finish();
    assert.equal((await next).sessionId, sessionId);
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000 - 1);
    await assert.rejects(call({ sessionId, task: 'Still present', model: 'other' }, signal), {
      code: 'SESSION_MODEL_MISMATCH',
    });
    await vi.advanceTimersByTimeAsync(1);
    await assert.rejects(call({ sessionId, task: 'Expired' }, signal), {
      code: 'SESSION_NOT_FOUND',
    });
    const local = sessionDelegate(shutdown.signal, undefined, []);
    const last = await local({ task: 'Last' }, signal);
    assert.equal(last.requestedModel, null);
    failTurn = true;
    await assert.rejects(local({ sessionId: last.sessionId, task: 'Fail' }, signal), {
      code: 'CODEX_FAILED',
    });
    failTurn = false;
    const request = new AbortController();
    started = () => request.abort();
    await assert.rejects(local({ sessionId: last.sessionId, task: 'Cancel' }, request.signal), {
      code: 'CANCELLED',
    });
    await call({ task: 'Idle during shutdown' }, signal);
    started = () => shutdown.abort();
    await assert.rejects(local({ sessionId: last.sessionId, task: 'Shutdown' }, signal), {
      code: 'CANCELLED',
    });
    await assert.rejects(local({ task: 'After shutdown' }, signal), { code: 'CANCELLED' });
  } finally {
    shutdown.abort();
    vi.useRealTimers();
    run.mockReset();
  }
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
