import * as vscode from 'vscode';
import { copyFile, mkdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { baseUrl, codexConfig, testGateway, OPENROUTER_CURSOR, OPENROUTER_CODEX, VERCEL_CURSOR, NINE_ROUTER, type Protocol } from './gateway';
import { createDelegation, createRouterSidebar, showDocument } from './router-ui';
import { startDelegationServer } from './mcp';

interface CursorApi {
  mcp?: {
    registerServer(config: { name: string; server: { url: string } }): void;
    unregisterServer(name: string): void;
  };
}

async function registerCursorDelegation(context: vscode.ExtensionContext) {
  const { mcp } = (vscode as typeof vscode & { cursor?: CursorApi }).cursor ?? {};
  if (typeof mcp?.registerServer !== 'function' || typeof mcp.unregisterServer !== 'function') return;
  const name = 'cursor-codex-connector';
  const server = await startDelegationServer(createDelegation(context));
  try {
    mcp.registerServer({ name, server: server.config });
  } catch (error) {
    server.dispose();
    throw error;
  }
  context.subscriptions.push({ dispose: () => mcp.unregisterServer(name) }, server);

  // Cursor 3.33 exposes MCP registration but does not expose plugin-path registration.
  const skillDir = join(homedir(), '.cursor', 'skills', 'ccc');
  await mkdir(skillDir, { recursive: true });
  try {
    await copyFile(join(context.extensionPath, 'skills', 'ccc', 'SKILL.md'), join(skillDir, 'SKILL.md'), constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

async function askRoute(protocol: Protocol) {
  const cursor = protocol === 'cursor';
  const presets: (vscode.QuickPickItem & { endpoint?: string; envKey?: string; model?: string })[] = [
    { label: 'Local OpenAI-compatible gateway', endpoint: cursor ? undefined : NINE_ROUTER, envKey: 'CODEX_GATEWAY_API_KEY' },
    { label: 'OpenRouter', endpoint: cursor ? OPENROUTER_CURSOR : OPENROUTER_CODEX, model: '~openai/gpt-sol-latest', envKey: 'OPENROUTER_API_KEY' },
    ...(cursor ? [{ label: 'Vercel AI Gateway', endpoint: VERCEL_CURSOR, envKey: 'AI_GATEWAY_API_KEY' }] : []),
    { label: 'Custom gateway' },
  ];
  const preset = await vscode.window.showQuickPick(presets, { placeHolder: 'Choose a gateway' });
  if (!preset) return;
  const endpoint = await vscode.window.showInputBox({
    title: 'Gateway base URL', value: preset.endpoint,
    prompt: cursor ? 'Use the gateway endpoint documented for Cursor.' : 'Use a base URL without the operation suffix.',
    validateInput(value) {
      try { baseUrl(value, cursor); } catch (error) { return error instanceof Error ? error.message : String(error); }
    },
  });
  if (endpoint === undefined) return;
  const model = await vscode.window.showInputBox({
    title: 'Exact gateway model ID', value: preset.model,
    prompt: 'Use the model ID or alias from the gateway catalog.',
    validateInput: (value) => !value.trim() || /[\x00-\x1F\x7F]/.test(value) ? 'Enter a valid model ID.' : undefined,
  });
  if (model === undefined) return;
  return { endpoint: baseUrl(endpoint, cursor), model: model.trim(), envKey: preset.envKey };
}

async function setupCursor() {
  const proceed = 'Show BYOK setup';
  const choice = await vscode.window.showWarningMessage(
    'Cursor’s OpenAI BYOK override is global and can break Grok, Composer, or other BYOK routes.',
    { modal: true, detail: 'To keep Cursor’s built-in models and a custom gateway available side by side, leave Cursor OpenAI BYOK and the override off and run Generate Codex Gateway Configuration instead. For the native model picker, use a separate Cursor user-data directory or toggle BYOK manually.' },
    proceed,
  );
  if (choice !== proceed) return;
  const route = await askRoute('cursor');
  if (!route) return;
  await showDocument('markdown', `# Cursor model picker setup

1. In Cursor Settings → Models → API Keys, enter your gateway key in OpenAI API Key.
2. Enable Override OpenAI Base URL and paste \`${route.endpoint}\`.
3. Add and enable this exact model ID: \`${route.model.replaceAll('`', '\\`')}\`.
4. In a new local Chat or Agent thread, select the model explicitly and send a small prompt.
5. Check the gateway's activity or request logs for the selected model.

The gateway must be reachable from Cursor's infrastructure and support the request format used by your Cursor build.
Before switching back to Grok or Composer in this instance, turn off both Use OpenAI API Key and Override OpenAI Base URL in Cursor Settings → Models.
`);
}

async function setupCodex() {
  const route = await askRoute('responses');
  if (!route) return;
  const envKey = await vscode.window.showInputBox({
    title: 'Gateway API key environment variable name', value: route.envKey ?? 'CODEX_GATEWAY_API_KEY',
    prompt: 'Enter the variable name only. Leave blank for a gateway that does not require authentication.',
    validateInput: (value) => value.trim() && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.trim()) ? 'Enter a variable name, not the key.' : undefined,
  });
  if (envKey === undefined) return;
  const authHint = envKey.trim()
    ? `# Make ${envKey.trim()} available to the Cursor process before restarting it.\n` : '';
  await showDocument('toml', `# Open Codex Settings → Open config.toml in the official Codex extension.
# Merge top-level keys before the first TOML table and update the matching provider table if present.
# To use Cursor's built-in models alongside Codex, turn off Cursor's OpenAI BYOK key and URL override.
# Restart Cursor and start a new Codex thread after saving the user config.
${authHint}
${codexConfig({ ...route, envKey: envKey.trim() })}`);
}

async function runProbe() {
  const selected = await vscode.window.showQuickPick<vscode.QuickPickItem & { protocol: Protocol }>([
    { label: 'Codex Responses API', protocol: 'responses' },
    { label: 'Cursor gateway adapter (Responses-shaped input)', protocol: 'cursor' },
    { label: 'Standard Chat Completions API', protocol: 'chat' },
  ], { placeHolder: 'Choose the API wire format to test' });
  if (!selected) return;
  const route = await askRoute(selected.protocol);
  if (!route) return;
  const apiKey = await vscode.window.showInputBox({
    title: `Optional API key for ${new URL(route.endpoint).host}`,
    password: true, ignoreFocusOut: true,
    prompt: 'Sent only to this endpoint for the test; never saved. Leave blank for no authentication.',
  });
  if (apiKey === undefined) return;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Testing gateway SSE streaming…' },
    () => testGateway({ ...route, protocol: selected.protocol, apiKey: apiKey.trim() }));
  vscode.window.showInformationMessage(`Gateway streamed text and a completion event for ${route.model}.`);
}

export function activate(context: vscode.ExtensionContext) {
  const sidebar = createRouterSidebar(context);
  let activeCommand = false;
  for (const [id, handler] of Object.entries({ ...sidebar.handlers, setupCursor, setupCodex, testGateway: runProbe })) {
    context.subscriptions.push(vscode.commands.registerCommand(`cursorCodex.${id}`, async (argument: string, action?: string, placement?: string) => {
      if (activeCommand) return;
      activeCommand = true;
      try {
        await handler(argument, action, placement);
      } catch (error) {
        vscode.window.showErrorMessage(`Cursor Codex Connector: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        activeCommand = false;
        sidebar.refresh();
      }
    }));
  }
  const registerDelegation = () => registerCursorDelegation(context).catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : 'Unknown error';
    console.warn(`Cursor Codex Connector: could not start /ccc: ${detail}`);
    void vscode.window.showWarningMessage('Cursor Codex Connector could not start the local /ccc MCP integration.');
  });
  if (vscode.workspace.isTrusted) return registerDelegation();
  context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => void registerDelegation()));
}
