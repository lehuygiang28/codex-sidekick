import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, vi } from 'vitest';
import { openCodeAnswer, openCodeConfig, opencodeDelegate } from '../src/opencode.js';

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { promisify } = await import('node:util');
  return { ...original, execFile: Object.assign(vi.fn(), { [promisify.custom]: vi.fn() }) };
});

function installedOpenCodeBin(): string {
  const require = createRequire(import.meta.url);
  const packageJsonPath = require.resolve('@opencode/cli/package.json');
  const packageDir = dirname(packageJsonPath);
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
    bin?: { opencode?: string };
  };
  const binRel = packageJson.bin?.opencode;
  assert.ok(binRel);
  return join(packageDir, binRel);
}

function mockOpenCodeRun(assertBinary: (binary: string) => void) {
  const run = vi.mocked(promisify(execFile));
  run.mockImplementation((binary, args, options) => {
    assertBinary(binary);
    assert.deepEqual(args, ['run', '--format', 'json', '--model', 'sidekick/cx__gpt-6.2-sol']);
    const env = (options as { env: NodeJS.ProcessEnv }).env;
    assert.match(env.OPENCODE_CONFIG_CONTENT ?? '', /cx\/gpt-6\.2-sol/);
    assert.equal(env.SIDEKICK_PROVIDER_API_KEY, 'fixture-key');
    assert.equal(env.SIDEKICK_MCP_TOKEN, undefined);
    const stdin = Object.assign(new EventEmitter(), {
      end: (chunk: string) => {
        assert.equal(chunk, 'Reply OK');
      },
      destroy: vi.fn(),
    });
    const work = Promise.resolve({
      stdout: `${JSON.stringify({ type: 'text', part: { type: 'text', text: 'OK' } })}\n`,
      stderr: '',
    });
    return Object.assign(work, { child: { stdin } }) as unknown as ReturnType<typeof run>;
  });
}

test('OpenCode config names gateway models without embedding the provider key', () => {
  const config = openCodeConfig('https://gateway.example/v1', ['cx/gpt-6.2-sol']);
  assert.match(config, /sidekick\/cx__gpt-6\.2-sol/);
  assert.match(config, /"modelID":"cx\/gpt-6\.2-sol"/);
  assert.match(config, /SIDEKICK_PROVIDER_API_KEY/);
  assert.doesNotMatch(config, /sk-|fixture-key/);
  assert.equal(
    openCodeAnswer(
      [
        JSON.stringify({ type: 'reasoning', part: { type: 'reasoning', text: 'hidden' } }),
        JSON.stringify({ type: 'text', part: { type: 'text', text: 'O' } }),
        JSON.stringify({ type: 'text', part: { type: 'text', text: 'K' } }),
      ].join('\n'),
    ),
    'OK',
  );
});

test('OpenCode worker sends the task on stdin and reads JSON text', async () => {
  const previousBin = process.env.SIDEKICK_OPENCODE_BIN;
  delete process.env.SIDEKICK_OPENCODE_BIN;
  try {
    mockOpenCodeRun((binary) => assert.equal(binary, installedOpenCodeBin()));
    const delegate = opencodeDelegate({
      provider: 'https://gateway.example/v1',
      key: 'fixture-key',
      models: ['cx/gpt-6.2-sol'],
    });
    await assert.rejects(
      delegate(
        { sessionId: '00000000-0000-4000-8000-000000000001', task: 'x' },
        new AbortController().signal,
      ),
      {
        code: 'SESSIONS_UNSUPPORTED',
      },
    );
    assert.deepEqual(
      await delegate({ task: 'Reply OK', model: 'cx/gpt-6.2-sol' }, new AbortController().signal),
      {
        requestedModel: 'cx/gpt-6.2-sol',
        text: 'OK',
      },
    );
  } finally {
    if (previousBin === undefined) delete process.env.SIDEKICK_OPENCODE_BIN;
    else process.env.SIDEKICK_OPENCODE_BIN = previousBin;
  }
});

test('OpenCode worker uses SIDEKICK_OPENCODE_BIN when set', async () => {
  const previousBin = process.env.SIDEKICK_OPENCODE_BIN;
  const fixture = join(fileURLToPath(import.meta.url), '..', 'fixtures', 'opencode-bin');
  process.env.SIDEKICK_OPENCODE_BIN = fixture;
  try {
    mockOpenCodeRun((binary) => assert.equal(binary, fixture));
    const delegate = opencodeDelegate({
      provider: 'https://gateway.example/v1',
      key: 'fixture-key',
      models: ['cx/gpt-6.2-sol'],
    });
    assert.deepEqual(
      await delegate({ task: 'Reply OK', model: 'cx/gpt-6.2-sol' }, new AbortController().signal),
      {
        requestedModel: 'cx/gpt-6.2-sol',
        text: 'OK',
      },
    );
  } finally {
    if (previousBin === undefined) delete process.env.SIDEKICK_OPENCODE_BIN;
    else process.env.SIDEKICK_OPENCODE_BIN = previousBin;
  }
});
