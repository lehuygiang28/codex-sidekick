import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

export interface DashboardState {
  endpoint: string;
  hasKey: boolean;
  paused?: boolean;
  localModelCount: number;
  catalog?: { count: number; fetchedAt: number; ttl: number };
  routes: { alias: string; model: string; source?: { label: string }; disabled?: boolean }[];
}

const connectionActions = new Set(['base', 'key', 'removeKey', 'check', 'refreshModels', 'catalog', 'resetCatalog']);
const routeActions = new Set(['edit', 'test', 'codex', 'native', 'remove', 'toggle']);
export const dashboardViewId = 'cursorCodex.dashboard';

export function registerDashboard(context: vscode.ExtensionContext, getState: () => Promise<DashboardState>) {
  let current: vscode.WebviewView | undefined;
  async function refresh() {
    const view = current;
    if (!view) return;
    try {
      await view.webview.postMessage({ type: 'state', state: await getState() });
    } catch {
      await view.webview.postMessage({ type: 'unavailable' });
    }
  }

  context.subscriptions.push(vscode.window.registerWebviewViewProvider(dashboardViewId, {
    resolveWebviewView(view) {
      current = view;
      const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
      view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
      const nonce = randomBytes(24).toString('base64');
      const asset = (name: string) => view.webview.asWebviewUri(vscode.Uri.joinPath(dist, name));
      const messages = view.webview.onDidReceiveMessage(async (message: { type?: unknown; action?: unknown; alias?: unknown; target?: unknown; placement?: unknown } | null) => {
        if (message?.type === 'ready') return refresh();
        if (message?.type === 'add') return vscode.commands.executeCommand('cursorCodex.addRoute');
        if (message?.type === 'toggleRouting') return vscode.commands.executeCommand('cursorCodex.toggleRouting');
        if (message?.type === 'restoreRouting') return vscode.commands.executeCommand('cursorCodex.restoreRouting');
        if (message?.type === 'move' && typeof message.alias === 'string' && typeof message.target === 'string'
          && (message.placement === 'before' || message.placement === 'after')) {
          return vscode.commands.executeCommand('cursorCodex.moveRoute', message.alias, message.target, message.placement);
        }
        const { type, action, alias } = message ?? {};
        if (typeof action !== 'string') return;
        if (type === 'connection' && connectionActions.has(action)) {
          await vscode.commands.executeCommand('cursorCodex.connectionAction', action);
        }
        if (type === 'route' && routeActions.has(action) && typeof alias === 'string') {
          await vscode.commands.executeCommand('cursorCodex.routeAction', alias, action);
        }
      });
      const visibility = view.onDidChangeVisibility(() => void refresh());
      view.onDidDispose(() => {
        messages.dispose();
        visibility.dispose();
        if (current === view) current = undefined;
      });
      view.webview.html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}';">
  <title>Model Gateway Routing Dashboard</title>
  <link rel="stylesheet" href="${asset('dashboard.css')}">
</head>
<body>
  <div id="root"><p class="loading" role="status">Loading model routes…</p></div>
  <script nonce="${nonce}" src="${asset('dashboard.js')}"></script>
</body>
</html>`;
    },
  }));
  return () => void refresh();
}
