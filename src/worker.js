import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { z } from 'zod';

export const taskSchema = z.object({
  task: z.string().trim().min(1).max(48000),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/).optional(),
}).strict();

export function models() {
  const ids = (process.env.SIDEKICK_MODELS || '').split(',').map(id => id.trim()).filter(Boolean);
  return [...new Set(ids.map(id => taskSchema.shape.model.parse(id)))];
}

function executable() {
  const require = createRequire(import.meta.url);
  const dependency = createRequire(require.resolve('@openai/codex/package.json'));
  const triple = { linux: 'unknown-linux-musl', darwin: 'apple-darwin', win32: 'pc-windows-msvc' }[process.platform];
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  if (!arch || !triple) throw new Error('Unsupported Codex platform. Use Linux, macOS or Windows on x64 or arm64.');
  const pkg = dependency.resolve(`@openai/codex-${process.platform}-${process.arch}/package.json`);
  return join(dirname(pkg), 'vendor', `${arch}-${triple}`, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex');
}

let active = 0;
export async function delegate(input, signal, provider) {
  const { task, model } = taskSchema.parse(input);
  const allowed = models();
  const selected = model ?? allowed[0];
  if (model && !allowed.includes(model)) throw new Error('Model is not enabled. See list_models or omit model to use the default.');
  if (active >= 2) throw new Error('Both Codex workers are busy. Retry after a delegation finishes.');
  active++;
  let cwd;
  try {
    cwd = await mkdtemp(join(tmpdir(), 'codex-sidekick-'));
    const args = ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--ignore-rules',
      '-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}',
      ...['shell_tool', 'unified_exec', 'plugins', 'hooks', 'multi_agent'].flatMap(feature => ['--disable', feature]),
      ...(provider ? ['--ignore-user-config', '-c', 'model_provider="sidekick"',
        '-c', 'model_providers.sidekick.name="Sidekick"',
        '-c', `model_providers.sidekick.base_url=${JSON.stringify(provider)}`,
        '-c', 'model_providers.sidekick.env_key="SIDEKICK_PROVIDER_API_KEY"',
        '-c', 'model_providers.sidekick.wire_api="responses"'] : []),
      ...(selected ? ['--model', selected] : []), '-'];
    const env = { ...process.env };
    delete env.SIDEKICK_MCP_TOKEN;
    const pending = promisify(execFile)(executable(), args, { cwd, env, signal, timeout: 90000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, windowsHide: true });
    pending.child.stdin.on('error', () => {});
    pending.child.stdin.end(task);
    let stdout;
    try { ({ stdout } = await pending); }
    catch { throw new Error(signal?.aborted ? 'Delegation cancelled.' : 'Codex failed or timed out. Check Codex login, provider configuration, and model access.'); }
    if (!stdout.trim()) throw new Error('Codex returned no final answer.');
    return { requestedModel: selected ?? null, text: stdout.trim() };
  } finally {
    try { if (cwd) await rm(cwd, { recursive: true, force: true }); } finally { active--; }
  }
}
