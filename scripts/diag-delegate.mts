import { resolve } from 'node:path';
import { config } from '../src/config.js';
import { runtimeEnv } from '../src/runtime-env.js';
import { createNodeDelegate } from '../src/node-delegate.js';
import { DelegationError } from '../src/delegation-error.js';

const envFile = resolve(process.cwd(), '.env');
const base = runtimeEnv({ ...process.env, SIDEKICK_ENV_FILE: envFile });
const settings = config(base, false);

async function probeGateway(model: string) {
  const response = await fetch(`${settings.provider}/responses`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
    headers: {
      Authorization: `Bearer ${settings.key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      input: 'Reply with exactly: OK',
      stream: false,
      store: false,
      max_output_tokens: 64,
    }),
  });
  const body = await response.text();
  return { status: response.status, body: body.slice(0, 500) };
}

const models = ['cx/gpt-6.2-sol', 'cx/gpt-6.2-astra'];
console.log('cli', settings.cli);
console.log('provider', settings.provider);
console.log('allowlist', settings.models.join(', '));

for (const model of models) {
  try {
    const gateway = await probeGateway(model);
    console.log(
      `gateway ${model}`,
      gateway.status,
      gateway.body.replace(/\s+/g, ' ').slice(0, 200),
    );
  } catch (error) {
    console.log(`gateway ${model}`, error instanceof Error ? error.message : error);
  }
}

const nodeDelegate = createNodeDelegate(settings, new AbortController().signal);
for (const model of models) {
  try {
    const result = await nodeDelegate(
      { task: 'Reply with exactly: OK', model },
      new AbortController().signal,
    );
    console.log(`node ${model}`, 'OK', JSON.stringify(result.text));
  } catch (error) {
    if (error instanceof DelegationError) console.log(`node ${model}`, error.code, error.message);
    else console.log(`node ${model}`, error);
  }
}
