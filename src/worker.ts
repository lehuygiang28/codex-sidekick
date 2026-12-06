import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { parseModels, selectModel, taskSchema, type Result, type Task } from './config.js';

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
export async function delegate(
  input: Task,
  signal?: AbortSignal,
  provider?: string,
  allowed = models(),
): Promise<Result> {
  signal?.throwIfAborted();
  const parsed = taskSchema.parse(input);
  const selected = selectModel(parsed, allowed);
  if (active >= 2)
    throw new Error('Both Codex workers are busy. Retry after a delegation finishes.');
  active++;
  try {
    const cwd = await mkdtemp(join(tmpdir(), 'codex-sidekick-'));
    try {
      const args = [
        'exec',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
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
              'model_provider="sidekick"',
              '-c',
              'model_providers.sidekick.name="Sidekick"',
              '-c',
              `model_providers.sidekick.base_url=${JSON.stringify(provider)}`,
              '-c',
              'model_providers.sidekick.env_key="SIDEKICK_PROVIDER_API_KEY"',
              '-c',
              'model_providers.sidekick.wire_api="responses"',
            ]
          : []),
        ...(selected ? ['--model', selected] : []),
        '-',
      ];
      const env = { ...process.env };
      delete env.SIDEKICK_MCP_TOKEN;
      const pending = promisify(execFile)(executable(), args, {
        cwd,
        env,
        signal,
        timeout: 90000,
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
      } catch {
        throw new Error(
          signal?.aborted
            ? 'Delegation cancelled.'
            : 'Codex failed or timed out. Check Codex login, provider configuration, and model access.',
        );
      }
      if (!stdout.trim()) throw new Error('Codex returned no final answer.');
      return { requestedModel: selected ?? null, text: stdout.trim() };
    } finally {
      await rm(cwd, { recursive: true, force: true, maxRetries: 5 });
    }
  } finally {
    active--;
  }
}
