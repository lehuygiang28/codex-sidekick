import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import type { Env } from './config.js';

const runtimeKeys = [
  'HOST',
  'PORT',
  'SIDEKICK_HTTP_ENABLED',
  'SIDEKICK_MCP_TOKEN',
  'SIDEKICK_PROVIDER_URL',
  'SIDEKICK_PROVIDER_API_KEY',
  'SIDEKICK_ALLOW_INSECURE_PROVIDER_HTTP',
  'SIDEKICK_MODELS',
  'SIDEKICK_CLI',
  'SIDEKICK_OPENCODE_BIN',
] as const;

export function runtimeEnv(env: Env): Env {
  const path = env.SIDEKICK_ENV_FILE;
  if (!path) return env;

  try {
    const file = parseEnv(readFileSync(path, 'utf8'));
    return Object.fromEntries(runtimeKeys.map((key) => [key, env[key] ?? file[key]]));
  } catch {
    throw new Error('Could not load the runtime configuration file set by SIDEKICK_ENV_FILE.');
  }
}
