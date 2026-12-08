import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { selectModel, type Config, type Delegate } from './config.js';
import { DelegationError } from './delegation-error.js';
import { remoteEnvironment } from './worker.js';

const exec = promisify(execFile);

export function openCodeModelKey(id: string) {
  return id.replaceAll('/', '__');
}

export function openCodeConfig(provider: string, models: string[]) {
  return JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    ...(models[0] ? { model: `sidekick/${openCodeModelKey(models[0])}` } : {}),
    providers: {
      sidekick: {
        name: 'Sidekick',
        env: ['SIDEKICK_PROVIDER_API_KEY'],
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: provider },
        models: Object.fromEntries(
          models.map((id) => [openCodeModelKey(id), { name: id, modelID: id }]),
        ),
      },
    },
    permissions: [
      'shell',
      'edit',
      'read',
      'glob',
      'grep',
      'webfetch',
      'websearch',
      'skill',
      'subagent',
    ].map((action) => ({ action, resource: '*', effect: 'deny' })),
  });
}

/** Join OpenCode `--format json` text deltas. Reasoning events are omitted. */
export function openCodeAnswer(stdout: string) {
  let text = '';
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event: { type?: unknown; part?: { type?: unknown; text?: unknown } };
    try {
      event = JSON.parse(line) as typeof event;
    } catch {
      continue;
    }
    if (event.type === 'text' && event.part?.type === 'text' && typeof event.part.text === 'string')
      text += event.part.text;
  }
  return text.trim();
}

function executable() {
  const configured = process.env.SIDEKICK_OPENCODE_BIN?.trim();
  if (configured) return configured;
  try {
    const require = createRequire(import.meta.url);
    const packageJsonPath = require.resolve('@opencode/cli/package.json');
    const packageDir = dirname(packageJsonPath);
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
      bin?: { opencode?: string };
    };
    const binRel = packageJson.bin?.opencode;
    if (binRel) return join(packageDir, binRel);
  } catch {
    // optional install or resolve failure — use PATH
  }
  return 'opencode';
}

let active = 0;

export function opencodeDelegate(settings: Pick<Config, 'provider' | 'key' | 'models'>): Delegate {
  return async (task, signal) => {
    if (task.sessionId)
      throw new DelegationError(
        'SESSIONS_UNSUPPORTED',
        'OpenCode CLI delegation does not resume Codex sessions. Omit sessionId and include the relevant context in task.',
      );
    if (signal.aborted) throw new DelegationError('CANCELLED', 'Delegation cancelled.');
    const model = selectModel(task, settings.models);
    if (!model)
      throw new DelegationError(
        'MODEL_NOT_ENABLED',
        'Model is not enabled. Call list_models and use an enabled ID or omit model for the default.',
      );
    if (active >= 2)
      throw new DelegationError(
        'BUSY',
        'Both OpenCode workers are busy. Retry after a delegation finishes.',
        true,
      );
    active++;
    try {
      const root = await mkdtemp(join(tmpdir(), 'opencode-sidekick-'));
      try {
        const home = join(root, 'home');
        const cwd = join(root, 'work');
        await mkdir(home, { mode: 0o700, recursive: true });
        await mkdir(cwd, { mode: 0o700, recursive: true });
        const env = remoteEnvironment(home, settings.key, process.env);
        env.XDG_CONFIG_HOME = home;
        env.XDG_DATA_HOME = join(home, 'data');
        env.XDG_STATE_HOME = join(home, 'state');
        env.XDG_CACHE_HOME = join(home, 'cache');
        env.OPENCODE_CONFIG_CONTENT = openCodeConfig(settings.provider, settings.models);
        env.OPENCODE_DISABLE_PROJECT_CONFIG = '1';
        env.OPENCODE_DISABLE_CLAUDE_CODE = '1';
        delete env.SIDEKICK_MCP_TOKEN;
        const timeout = AbortSignal.timeout(90000);
        const bin = executable();
        const pending = exec(
          bin,
          ['run', '--format', 'json', '--model', `sidekick/${openCodeModelKey(model)}`],
          {
            cwd,
            env,
            shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin),
            signal: AbortSignal.any([signal, timeout]),
            killSignal: 'SIGKILL',
            maxBuffer: 1024 * 1024,
            windowsHide: true,
          },
        );
        const stdin = pending.child.stdin!;
        stdin.on('error', stdin.destroy.bind(stdin, undefined));
        stdin.end(task.task);
        let stdout = '';
        try {
          ({ stdout } = await pending);
        } catch (error) {
          if (signal.aborted) throw new DelegationError('CANCELLED', 'Delegation cancelled.');
          if (timeout.aborted)
            throw new DelegationError(
              'TIMEOUT',
              'OpenCode timed out after 90 seconds. Try splitting the task or using a faster enabled model.',
            );
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
            throw new DelegationError(
              'OUTPUT_LIMIT',
              'OpenCode exceeded its output limit. Ask for a shorter answer or split the task.',
            );
          if (code === 'ENOENT')
            throw new DelegationError(
              'OPENCODE_FAILED',
              'OpenCode CLI was not found. Install it or set SIDEKICK_OPENCODE_BIN to the executable.',
            );
          const detail = typeof code === 'number' ? ` (exitCode: ${code})` : '';
          throw new DelegationError(
            'OPENCODE_FAILED',
            `OpenCode failed${detail}. Try an enabled model; if the failure persists, ask the operator to check OpenCode and gateway configuration.`,
          );
        }
        const text = openCodeAnswer(stdout);
        if (!text)
          throw new DelegationError(
            'NO_ANSWER',
            'OpenCode returned no final answer. Try a more focused task or another enabled model.',
          );
        return { requestedModel: model, text };
      } finally {
        await rm(root, { recursive: true, force: true, maxRetries: 5 });
      }
    } finally {
      active--;
    }
  };
}
