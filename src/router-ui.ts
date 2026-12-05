import * as vscode from 'vscode';
import { baseUrl, codexConfig, listModels, testGateway, NINE_ROUTER } from './gateway';
import { referenceModels, parseLocalModels, routeAlias, modelIdentity, matchingTargets, type CursorModel } from './cursor-models';

interface Route {
  alias: string;
  model: string;
  source?: CursorModel;
}

interface Connection {
  endpoint: string;
  routes: Route[];
}

interface GatewayCatalog {
  endpoint: string;
  models: string[];
  fetchedAt: number;
}

const stateKey = 'nineRouterConnection';
const catalogKey = 'localCursorModelReferences';
const gatewayCatalogKey = 'nineRouterModelCatalog';
const gatewayCatalogTtl = 30 * 60 * 1000;
const envKey = 'NINE_ROUTER_API_KEY';
const secretKey = (endpoint: string) => `nineRouterKey:${endpoint}`;
const defaultConnection: Connection = { endpoint: NINE_ROUTER, routes: [] };

export async function showDocument(language: string, content: string) {
  const document = await vscode.workspace.openTextDocument({ language, content });
  await vscode.window.showTextDocument(document);
}

async function setEndpoint(context: vscode.ExtensionContext, connection: Connection) {
  const endpoint = await vscode.window.showInputBox({
    title: '9Router base URL', value: connection.endpoint,
    prompt: 'Use the OpenAI-compatible URL, usually ending in /v1.',
    validateInput(value) {
      try { baseUrl(value); } catch (error) { return error instanceof Error ? error.message : String(error); }
    },
  });
  if (endpoint === undefined) return;
  const normalized = baseUrl(endpoint);
  if (normalized === connection.endpoint) return;
  if (connection.routes.length) {
    const confirm = 'Change URL and clear routes';
    const choice = await vscode.window.showWarningMessage('Saved routes belong to the current endpoint.', { modal: true }, confirm);
    if (choice !== confirm) return;
  }
  await context.globalState.update(gatewayCatalogKey, undefined);
  await context.globalState.update(stateKey, { endpoint: normalized, routes: [] });
}

async function setKey(context: vscode.ExtensionContext, endpoint: string) {
  const key = await vscode.window.showInputBox({
    title: `9Router API key for ${new URL(endpoint).host}`, password: true, ignoreFocusOut: true,
    prompt: 'Saved in editor SecretStorage for this URL. Clear it with Remove API Key.',
    validateInput: (value) => value.trim() ? undefined : 'Enter a key, or press Esc to cancel.',
  });
  if (key === undefined || key.trim() === await context.secrets.get(secretKey(endpoint))) return;
  await context.globalState.update(gatewayCatalogKey, undefined);
  await context.secrets.store(secretKey(endpoint), key.trim());
}

async function loadGatewayModels(context: vscode.ExtensionContext, connection: Connection, apiKey?: string, force = false) {
  const cached = context.globalState.get<GatewayCatalog>(gatewayCatalogKey);
  if (!force && cached?.endpoint === connection.endpoint && Date.now() - cached.fetchedAt < gatewayCatalogTtl) {
    return cached.models;
  }
  const models = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Loading 9Router models…' },
    () => listModels({ endpoint: connection.endpoint, apiKey }));
  await context.globalState.update(gatewayCatalogKey, { endpoint: connection.endpoint, models, fetchedAt: Date.now() });
  return models;
}

async function editLocalModels(context: vscode.ExtensionContext) {
  const existing = context.globalState.get<CursorModel[]>(catalogKey, []);
  const value = await vscode.window.showInputBox({
    title: 'Edit My Cursor Models', value: existing.map((model) => model.label).join(', '),
    prompt: 'Enter names or IDs from your Cursor picker, separated by commas. Saved on this device.',
    validateInput(text) {
      try { parseLocalModels(text); } catch (error) { return error instanceof Error ? error.message : String(error); }
    },
  });
  if (value !== undefined) await context.globalState.update(catalogKey, parseLocalModels(value));
}

async function saveRoute(context: vscode.ExtensionContext, connection: Connection, apiKey?: string, existing?: Route) {
  const localModels = context.globalState.get<CursorModel[]>(catalogKey, []);
  let source = existing?.source;
  if (!existing) {
    const unavailable = new Set(connection.routes.flatMap(({ source }) => source ? [modelIdentity(source)] : []));
    const available = [];
    for (const [models, description] of [[localModels, 'My Cursor Models'], [referenceModels, 'Public reference']] as const) {
      for (const model of models) {
        const identity = modelIdentity(model);
        if (unavailable.has(identity)) continue;
        unavailable.add(identity);
        available.push({ ...model, description });
      }
    }
    const picked = await vscode.window.showQuickPick<vscode.QuickPickItem & { id?: string }>([
      { label: 'Custom route without a Cursor reference' },
      ...available,
    ], {
      title: 'Add Model Route · Unmapped Cursor Models', matchOnDescription: true,
      placeHolder: 'To change a mapped model, select its existing route in the sidebar',
    });
    if (!picked) return;
    if (picked.id) source = { id: picked.id, label: picked.label };
  }
  const alias = await vscode.window.showInputBox({
    title: 'Model Route · Alias', placeHolder: 'router-codex',
    value: existing?.alias ?? (source ? routeAlias(source.id) : undefined),
    prompt: 'Use a router- prefix to keep custom entries distinct from Cursor’s built-in models.',
    validateInput(value) {
      const aliasId = value.trim();
      if (!/^router-[a-z0-9][a-z0-9-]*$/.test(aliasId)) return 'Use router- followed by lowercase letters, digits, or hyphens.';
      if (connection.routes.some((route) => route.alias === aliasId && route.alias !== existing?.alias)) {
        return 'This alias already has a route. Edit or remove that route in the sidebar.';
      }
    },
  });
  if (alias === undefined) return;
  let catalog: string[] = [];
  try {
    catalog = await loadGatewayModels(context, connection, apiKey);
  } catch (error) {
    vscode.window.showWarningMessage(`Could not load 9Router models: ${error instanceof Error ? error.message : String(error)}`);
  }
  const matches = matchingTargets(source, catalog);
  const selected = await vscode.window.showQuickPick<vscode.QuickPickItem & { model?: string }>([
    ...matches.map((id) => ({ label: id, model: id, description: 'Matching model name' })),
    { label: 'Enter a model ID or combo manually' },
    ...catalog.filter((id) => !matches.includes(id)).map((id) => ({ label: id, model: id })),
  ], { title: 'Model Route · 9Router Target', placeHolder: 'Select the exact target model or combo' });
  if (!selected) return;
  const target = selected.model ?? await vscode.window.showInputBox({
    title: '9Router target model ID or combo',
    value: existing?.model,
    validateInput: (value) => !value.trim() || /[\x00-\x1F\x7F]/.test(value) ? 'Enter a model ID or combo.' : undefined,
  });
  if (target === undefined) return;
  const aliasId = alias.trim();
  const routes = connection.routes.filter((route) => route.alias !== existing?.alias);
  const sourceIdentity = source && modelIdentity(source);
  if (routes.some((route) => route.alias === aliasId || (!existing && route.source && modelIdentity(route.source) === sourceIdentity))) {
    vscode.window.showWarningMessage('This model or alias already has a route. Edit or remove the existing route.');
    return;
  }
  routes.push({ alias: aliasId, model: target.trim(), ...(source ? { source } : {}) });
  await context.globalState.update(stateKey, { ...connection, routes });
}

async function useRoute(context: vscode.ExtensionContext, connection: Connection, apiKey: string | undefined, route: Route) {
  const choices = ['Test Responses stream', 'Generate Codex configuration', 'Show native Cursor alias setup', 'Remove saved route', 'Edit route'];
  const action = await vscode.window.showQuickPick(choices, { placeHolder: `${route.alias} → ${route.model}` });
  switch (action) {
    case choices[0]:
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Testing 9Router Responses stream…' },
        () => testGateway({ ...connection, model: route.model, protocol: 'responses', apiKey }));
      vscode.window.showInformationMessage(`9Router streamed text and completion for ${route.model}.`);
      break;
    case choices[1]: {
      const auth = await vscode.window.showQuickPick(['API key via environment variable', 'No authentication'], {
        placeHolder: 'Choose how the Codex process will authenticate to 9Router',
      });
      if (!auth) return;
      await showDocument('toml', `# Merge into the user config opened by Codex Settings → Open config.toml.
# Keep Cursor’s OpenAI BYOK and URL override off for built-in models.
# If API-key auth is enabled, set ${envKey} for the Cursor process before restarting.
# The editor’s saved API key is for Connector requests only.
${codexConfig({ endpoint: connection.endpoint, model: route.model, envKey: auth === 'No authentication' ? '' : envKey })}`);
      break;
    }
    case choices[2]:
      await showDocument('plaintext', `Native Cursor custom model: ${route.alias}
9Router target: ${route.model}

Create this alias in the 9Router dashboard for a provider/model target, or name a 9Router combo ${route.alias} for a fallback chain. The saved Connector route does not modify the router.
If you prefer no alias, add the exact 9Router target ID directly in Cursor.
Use a separate Cursor user-data directory for BYOK, then run Set Up Cursor Model Picker there. Set the externally reachable, Cursor-compatible base URL and add the custom model explicitly.
The BYOK override does not isolate native Grok or Composer in that same instance.
`);
      break;
    case choices[3]:
      await context.globalState.update(stateKey, { ...connection, routes: connection.routes.filter((item) => item.alias !== route.alias) });
      break;
    case choices[4]:
      await saveRoute(context, connection, apiKey, route);
      break;
  }
}

async function connectionActions(context: vscode.ExtensionContext) {
  const connection = context.globalState.get(stateKey, defaultConnection);
  const apiKey = await context.secrets.get(secretKey(connection.endpoint));
  const models = context.globalState.get<CursorModel[]>(catalogKey);
  const gatewayCatalog = context.globalState.get<GatewayCatalog>(gatewayCatalogKey);
  const catalogSize = gatewayCatalog?.endpoint === connection.endpoint ? gatewayCatalog.models.length : undefined;
  const actions = [
    { id: 'base', label: 'Set Base URL', description: connection.endpoint, icon: 'link', run: () => setEndpoint(context, connection) },
    { id: 'key', label: 'Set API Key', description: apiKey ? 'Saved for this URL' : 'No saved key', icon: 'key', run: () => setKey(context, connection.endpoint) },
    { id: 'check', label: 'Check 9Router Connection', icon: 'pulse', run: async () => {
      const catalog = await loadGatewayModels(context, connection, apiKey, true);
      vscode.window.showInformationMessage(`9Router catalog reachable: ${catalog.length} model(s) or combo(s).`);
    } },
    { id: 'refreshModels', label: 'Refresh 9Router Models', description: catalogSize === undefined ? 'Not cached yet' : `${catalogSize} cached`, icon: 'refresh', run: async () => {
      const catalog = await loadGatewayModels(context, connection, apiKey, true);
      vscode.window.showInformationMessage(`9Router model catalog updated: ${catalog.length} model(s) or combo(s).`);
    } },
    { id: 'catalog', label: 'Edit My Cursor Models', description: models ? `${models.length} local models` : 'Public references available', icon: 'list-tree', run: () => editLocalModels(context) },
    ...(models ? [{ id: 'resetCatalog', label: 'Clear My Cursor Model List', icon: 'discard', run: async () => {
      const clear = 'Clear local list';
      if (await vscode.window.showWarningMessage('Clear your local Cursor model list? Saved routes will be kept.', { modal: true }, clear) === clear) {
        await context.globalState.update(catalogKey, undefined);
      }
    } }] : []),
    ...(apiKey ? [{ id: 'removeKey', label: 'Remove API Key', icon: 'trash', run: async () => {
      await context.globalState.update(gatewayCatalogKey, undefined);
      await context.secrets.delete(secretKey(connection.endpoint));
    } }] : []),
  ];
  return { connection, apiKey, actions };
}

async function manageRouter(context: vscode.ExtensionContext) {
  const { connection, apiKey, actions } = await connectionActions(context);
  const menu = [
    ...actions,
    { label: 'Add Model Route', run: () => saveRoute(context, connection, apiKey) },
    ...connection.routes.map((route) => ({ label: route.alias, description: `→ ${route.model}`, run: () => useRoute(context, connection, apiKey, route) })),
  ];
  const selection = await vscode.window.showQuickPick(menu, { title: '9Router Connection and Model Routes' });
  if (selection) await selection.run();
}

export function createRouterSidebar(context: vscode.ExtensionContext) {
  const changed = new vscode.EventEmitter<void>();
  const providers = {
    'cursorCodex.connection': async () => {
      const { actions } = await connectionActions(context);
      return actions.map(({ id, label, description, icon }) => {
        const item = new vscode.TreeItem(label);
        item.description = description;
        item.tooltip = description ? `${label}: ${description}` : label;
        item.iconPath = new vscode.ThemeIcon(icon);
        item.command = { command: 'cursorCodex.connectionAction', title: label, arguments: [id] };
        return item;
      });
    },
    'cursorCodex.routes': () => {
      const { routes } = context.globalState.get(stateKey, defaultConnection);
      if (!routes.length) {
        const item = new vscode.TreeItem('Add your first route');
        item.iconPath = new vscode.ThemeIcon('add');
        item.command = { command: 'cursorCodex.addRoute', title: 'Add your first route' };
        return [item];
      }
      return routes.map((route) => {
        const item = new vscode.TreeItem(route.alias);
        item.id = route.alias;
        item.description = route.source ? `${route.source.label} → ${route.model}` : `→ ${route.model}`;
        item.tooltip = `${route.alias} → ${route.model}${route.source ? `\nCursor reference: ${route.source.label}` : ''}\nApplies to connector setup; native Cursor routing is unchanged.`;
        item.iconPath = new vscode.ThemeIcon('arrow-right');
        item.command = { command: 'cursorCodex.routeAction', title: 'Manage route', arguments: [route.alias] };
        return item;
      });
    },
  };
  for (const [viewId, getChildren] of Object.entries(providers)) {
    context.subscriptions.push(vscode.window.registerTreeDataProvider<vscode.TreeItem>(viewId, {
      onDidChangeTreeData: changed.event, getChildren, getTreeItem: (item) => item,
    }));
  }
  context.subscriptions.push(changed);
  return {
    refresh: () => changed.fire(),
    handlers: {
      open: () => vscode.commands.executeCommand('cursorCodex.connection.focus'),
      manage: () => manageRouter(context),
      addRoute: async () => {
        const { connection, apiKey } = await connectionActions(context);
        await saveRoute(context, connection, apiKey);
      },
      connectionAction: async (id: string) => {
        const { actions } = await connectionActions(context);
        await actions.find((action) => action.id === id)?.run();
      },
      routeAction: async (alias: string) => {
        const { connection, apiKey } = await connectionActions(context);
        const route = connection.routes.find((item) => item.alias === alias);
        if (route) await useRoute(context, connection, apiKey, route);
      },
    },
  };
}
