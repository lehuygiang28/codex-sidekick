import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { createNodeDelegate } from '../src/node-delegate.js';
import type { Config } from '../src/config.js';

vi.mock('../src/codex-sessions.js', () => ({
  sessionDelegate: () => async () => ({ requestedModel: 'cx/gpt-6.2-astra', text: 'from-codex' }),
}));

vi.mock('../src/opencode.js', () => ({
  opencodeDelegate: () => async () => ({ requestedModel: 'cx/gpt-6.2-sol', text: 'from-opencode' }),
}));

const settings = {
  enabled: true,
  token: 'x'.repeat(32),
  key: 'provider-key',
  models: ['cx/gpt-6.2-sol'],
  provider: 'https://gateway.example/v1',
  cli: 'codex',
  mode: 'Codex CLI',
} satisfies Config;

test('SIDEKICK_CLI selects the Codex or OpenCode worker', async () => {
  const signal = new AbortController().signal;
  assert.equal(
    (await createNodeDelegate(settings, signal)({ task: 'Reply OK' }, signal)).text,
    'from-codex',
  );
  assert.equal(
    (
      await createNodeDelegate({ ...settings, cli: 'opencode', mode: 'OpenCode CLI' }, signal)(
        { task: 'Reply OK' },
        signal,
      )
    ).text,
    'from-opencode',
  );
});
