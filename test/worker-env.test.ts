import { expect, test } from 'vitest';
import { remoteEnvironment } from '../src/worker.js';

test('remote Codex gets only its own home, runtime settings and provider credential', () => {
  const home = '/private/test-home';
  const env = remoteEnvironment(home, {
    HOME: '/operator',
    CODEX_HOME: '/operator/.codex',
    PATH: '/usr/bin',
    SIDEKICK_PROVIDER_API_KEY: ' fixture-key ',
    SIDEKICK_MCP_TOKEN: 'fixture-token',
    OTHER_SERVICE_SECRET: 'fixture-secret',
    HTTPS_PROXY: 'fixture-proxy',
  });
  expect(env).toEqual({
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: home,
    TMP: home,
    TEMP: home,
    TMPDIR: home,
    PATH: '/usr/bin',
    SIDEKICK_PROVIDER_API_KEY: 'fixture-key',
  });
  expect(remoteEnvironment(home, {}).SIDEKICK_PROVIDER_API_KEY).toBeUndefined();
});
