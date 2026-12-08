import { resolve } from 'node:path';
import { config } from '../src/config.js';
import { runtimeEnv } from '../src/runtime-env.js';
import { opencodeDelegate } from '../src/opencode.js';
import { DelegationError } from '../src/delegation-error.js';

const settings = config(
  runtimeEnv({ ...process.env, SIDEKICK_ENV_FILE: resolve('.env'), SIDEKICK_CLI: 'opencode' }),
  false,
);
console.log('cli', settings.cli);
const run = opencodeDelegate(settings);
try {
  const result = await run(
    { task: 'Reply with exactly: OK', model: 'cx/gpt-6.2-sol' },
    new AbortController().signal,
  );
  console.log('opencode', result.requestedModel, JSON.stringify(result.text));
} catch (error) {
  if (error instanceof DelegationError) console.log('opencode', error.code, error.message);
  else console.log('opencode', error instanceof Error ? error.message : error);
}
