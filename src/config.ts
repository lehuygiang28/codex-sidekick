import { z } from 'zod';
import { DelegationError } from './delegation-error.js';

export const presets = [
  ['cx/gpt-6.2-astra', 'GPT-6.2 Astra'],
  ['cx/gpt-6.2-sol', 'GPT-6.2 Sol'],
  ['cx/gpt-6.1-sol', 'GPT-6.1 Sol'],
  ['cx/gpt-5.6-sol', 'GPT-5.6 Sol'],
  ['cx/gpt-5.6-terra', 'GPT-5.6 Terra'],
  ['cx/gpt-5.6-luna', 'GPT-5.6 Luna'],
] as const;

const modelId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/);
export const cliSchema = z.enum(['codex', 'opencode']);
export type Cli = z.infer<typeof cliSchema>;

export function parseCli(value: string | undefined): Cli {
  if (value === undefined || value.trim() === '') return 'codex';
  const parsed = cliSchema.safeParse(value.trim().toLowerCase());
  if (!parsed.success) throw new Error('Set SIDEKICK_CLI to codex or opencode.');
  return parsed.data;
}

function cliMode(cli: Cli) {
  switch (cli) {
    case 'codex':
      return 'Codex CLI';
    case 'opencode':
      return 'OpenCode CLI';
    default: {
      const unexpected: never = cli;
      return unexpected;
    }
  }
}
export const sessionIdSchema = z.uuid();
export const taskSchema = z
  .object({ task: z.string().trim().min(1).max(48000), model: modelId.optional() })
  .strict();
export const mcpTaskSchema = taskSchema.extend({ sessionId: sessionIdSchema.optional() });
export type Task = z.infer<typeof mcpTaskSchema>;
export type Result = { requestedModel: string | null; text: string; sessionId?: string };
export type Delegate = (task: Task, signal: AbortSignal) => Promise<Result>;
export type Env = Record<string, string | undefined>;

export function parseModels(value: string | undefined, defaults: readonly string[] = []) {
  if (value === undefined) return [...defaults];
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return [...new Set(z.array(modelId).max(100).parse(ids))];
}

export function selectModel(task: Task, models: string[]) {
  if (task.model && !models.includes(task.model))
    throw new DelegationError(
      'MODEL_NOT_ENABLED',
      'Model is not enabled. Call list_models and use an enabled ID or omit model for the default.',
    );
  return task.model ?? models[0];
}

export function config(env: Env, edge: boolean) {
  const enabled = env.SIDEKICK_HTTP_ENABLED === 'true';
  const token = env.SIDEKICK_MCP_TOKEN ?? '';
  const key = (env.SIDEKICK_PROVIDER_API_KEY ?? '').trim();
  const url = URL.parse(env.SIDEKICK_PROVIDER_URL ?? '');
  const models = parseModels(
    env.SIDEKICK_MODELS,
    presets.map(([id]) => id),
  );
  const cli = edge ? 'codex' : parseCli(env.SIDEKICK_CLI);
  if (enabled) {
    if (!/^[A-Za-z0-9._~-]{32,}$/.test(token))
      throw new Error('Set a separate random SIDEKICK_MCP_TOKEN of at least 32 characters.');
    if (!key || key === token)
      throw new Error('Set SIDEKICK_PROVIDER_API_KEY separately from the MCP token.');
    if (
      !url ||
      !(
        url.protocol === 'https:' ||
        (!edge &&
          url.protocol === 'http:' &&
          (['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
            env.SIDEKICK_ALLOW_INSECURE_PROVIDER_HTTP === 'true'))
      ) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error(
        'Set SIDEKICK_PROVIDER_URL to an HTTPS Responses base URL without credentials, query or fragment. Node also allows loopback HTTP, or explicitly opted-in private HTTP.',
      );
    }
    if (!models.length) throw new Error('Enable at least one model in SIDEKICK_MODELS.');
  }
  return {
    enabled,
    token,
    key,
    models,
    provider: url?.href.replace(/\/+$/, '') ?? '',
    cli,
    mode: edge ? 'Responses API' : cliMode(cli),
  };
}

export type Config = ReturnType<typeof config>;
