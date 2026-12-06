import { test, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtimeEnv } from '../src/runtime-env.js';

test('Node HTTP runtime settings are explicitly loaded and cannot replace injected settings', async ({
  onTestFinished,
}) => {
  const dir = await mkdtemp(join(tmpdir(), 'sidekick-runtime-test-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'runtime.env');
  expect(() => runtimeEnv({ SIDEKICK_ENV_FILE: path })).toThrow(
    /Could not load the runtime configuration/,
  );
  await writeFile(
    path,
    'PORT=3000\nSIDEKICK_MODELS="cx/test"\nSIDEKICK_HTTP_ENABLED=true\nNODE_OPTIONS=ignored\n',
  );
  const settings = runtimeEnv({ SIDEKICK_ENV_FILE: path, PORT: '0', SIDEKICK_HTTP_ENABLED: '' });
  expect(settings).toMatchObject({
    PORT: '0',
    SIDEKICK_MODELS: 'cx/test',
    SIDEKICK_HTTP_ENABLED: '',
  });
  expect(settings).not.toHaveProperty('NODE_OPTIONS');
  const env = { PORT: '0' };
  expect(runtimeEnv(env)).toBe(env);
});
