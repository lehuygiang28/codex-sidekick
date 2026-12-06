import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import {
  parseModels,
  selectModel,
  mcpTaskSchema,
  sessionIdSchema,
  type Config,
  type Result,
  type Task,
} from './config.js';
import { DelegationError } from './delegation-error.js';

export function models() {
  return parseModels(process.env.SIDEKICK_MODELS);
}

export function codexPlatform(platform: string, architecture: string) {
  const triples: Record<string, string> = {
    linux: 'unknown-linux-musl',
    darwin: 'apple-darwin',
    win32: 'pc-windows-msvc',
  };
  const architectures: Record<string, string> = { x64: 'x86_64', arm64: 'aarch64' };
  const triple = triples[platform];
  const arch = architectures[architecture];
  if (!arch || !triple)
    throw new Error('Unsupported Codex platform. Use Linux, macOS or Windows on x64 or arm64.');
  return {
    package: `@openai/codex-${platform}-${architecture}`,
    triple: `${arch}-${triple}`,
    binary: platform === 'win32' ? 'codex.exe' : 'codex',
  };
}

function executable() {
  const require = createRequire(import.meta.url);
  const dependency = createRequire(require.resolve('@openai/codex/package.json'));
  const platform = codexPlatform(process.platform, process.arch);
  const pkg = dependency.resolve(`${platform.package}/package.json`);
  return join(dirname(pkg), 'vendor', platform.triple, 'bin', platform.binary);
}

let active = 0;
export const createRoot = () => mkdtemp(join(tmpdir(), 'codex-sidekick-'));
export const removeRoot = (root: string) =>
  rm(root, { recursive: true, force: true, maxRetries: 5 });

// Online tasks do not need the operator's login, proxy settings or other service secrets.
export function remoteEnvironment(
  home: string,
  key: string,
  parent: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: home,
    TMPDIR: home,
    TEMP: home,
    TMP: home,
    SIDEKICK_PROVIDER_API_KEY: key,
  };
  for (const name of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'SystemDrive',
    'LANG',
    'LC_ALL',
    'SSL_CERT_FILE',
  ]) {
    if (parent[name] !== undefined) env[name] = parent[name];
  }
  return env;
}

export function delegate(
  input: Task,
  signal?: AbortSignal,
  provider?: Pick<Config, 'provider' | 'key'>,
  allowed = models(),
): Promise<Result> {
  return run(input, signal, provider, allowed, createRoot);
}

export async function run(
  input: Task,
  signal: AbortSignal | undefined,
  provider: Pick<Config, 'provider' | 'key'> | undefined,
  allowed: string[],
  getRoot: () => Promise<string>,
  persist = false,
  previous?: { model: string | undefined },
): Promise<Result> {
  if (signal?.aborted) throw new DelegationError('CANCELLED', 'Delegation cancelled.');
  const parsed = mcpTaskSchema.parse(input);
  const selected = previous ? previous.model : selectModel(parsed, allowed);
  if (active >= 2)
    throw new DelegationError(
      'BUSY',
      'Both Codex workers are busy. Retry after a delegation finishes.',
      true,
    );
  active++;
  try {
    const root = await getRoot();
    try {
      const cwd = join(root, 'work');
      await mkdir(cwd, { mode: 0o700, recursive: true });
      const finalMessage = join(root, 'last-message.txt');
      if (previous) await rm(finalMessage, { force: true });
      const args = [
        'exec',
        ...(persist ? ['--json', '--output-last-message', finalMessage] : ['--ephemeral']),
        '--skip-git-repo-check',
        '-c',
        'sandbox_mode="read-only"',
        '--ignore-rules',
        '-c',
        'approval_policy="never"',
        '-c',
        'web_search="disabled"',
        '-c',
        'mcp_servers={}',
        ...['shell_tool', 'unified_exec', 'plugins', 'hooks', 'multi_agent'].flatMap((feature) => [
          '--disable',
          feature,
        ]),
        ...(provider
          ? [
              '--ignore-user-config',
              '-c',
              'shell_environment_policy.inherit="none"',
              '-c',
              'model_provider="sidekick"',
              '-c',
              'model_providers.sidekick.name="Sidekick"',
              '-c',
              `model_providers.sidekick.base_url=${JSON.stringify(provider.provider)}`,
              '-c',
              'model_providers.sidekick.env_key="SIDEKICK_PROVIDER_API_KEY"',
              '-c',
              'model_providers.sidekick.wire_api="responses"',
            ]
          : []),
        ...(selected ? ['--model', selected] : []),
        ...(previous ? ['resume', parsed.sessionId!] : []),
        '-',
      ];
      const home = join(root, 'home');
      if (provider) await mkdir(home, { mode: 0o700, recursive: true });
      const env = provider
        ? remoteEnvironment(home, provider.key, process.env)
        : { ...process.env };
      delete env.SIDEKICK_MCP_TOKEN;
      const timeout = AbortSignal.timeout(90000);
      const pending = promisify(execFile)(executable(), args, {
        cwd,
        env,
        signal: AbortSignal.any(signal ? [signal, timeout] : [timeout]),
        killSignal: 'SIGKILL',
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      // execFile uses piped stdin. A worker can exit before consuming its input.
      const stdin = pending.child.stdin!;
      stdin.on('error', stdin.destroy.bind(stdin, undefined));
      stdin.end(parsed.task);
      let stdout;
      try {
        ({ stdout } = await pending);
      } catch (error) {
        if (signal?.aborted) throw new DelegationError('CANCELLED', 'Delegation cancelled.');
        if (timeout.aborted)
          throw new DelegationError(
            'TIMEOUT',
            'Codex timed out after 90 seconds. Try splitting the task or using a faster enabled model.',
          );
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
          throw new DelegationError(
            'OUTPUT_LIMIT',
            'Codex exceeded its output limit. Ask for a shorter answer or split the task.',
          );
        const detail = typeof code === 'number' ? ` (exitCode: ${code})` : '';
        throw new DelegationError(
          'CODEX_FAILED',
          `Codex failed${detail}. Try an enabled model; if the failure persists, ask the operator to check Codex and gateway configuration.`,
        );
      }
      const text = (persist ? await readFile(finalMessage, 'utf8') : stdout).trim();
      if (!text)
        throw new DelegationError(
          'NO_ANSWER',
          'Codex returned no final answer. Try a more focused task or another enabled model.',
        );
      const result = { requestedModel: selected ?? null, text };
      if (!persist) return result;
      if (previous) return { ...result, sessionId: parsed.sessionId! };
      const match = /^\{"type":"thread\.started","thread_id":"([^"]+)"\}$/m.exec(stdout);
      const sessionId = sessionIdSchema.parse(match?.[1]);
      return { ...result, sessionId };
    } finally {
      if (!persist) await removeRoot(root);
    }
  } finally {
    active--;
  }
}
