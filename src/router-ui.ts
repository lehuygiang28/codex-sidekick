import * as vscode from 'vscode';
import { baseUrl, codexConfig, listModels, streamGateway, testGateway } from './gateway';
import { referenceModels, parseLocalModels, routeAlias, modelIdentity, matchingTargets, type CursorModel } from './cursor-models';
import { dashboardViewId, registerDashboard } from './sidebar';

interface Route {
  alias: string;
  model: string;
  source?: CursorModel;
  disabled?: boolean;
}

interface Connection {
  endpoint: string;
  routes: Route[];
  paused?: boolean;
}

interface GatewayCatalog {
  endpoint: string;
  models: string[];
  fetchedAt: number;
}

// Keep the original storage keys so existing routes, keys and catalogs survive upgrades.
const stateKey = 'nineRouterConnection';
const catalogKey = 'localCursorModelReferences';
const gatewayCatalogKey = 'nineRouterModelCatalog';
const gatewayCatalogTtl = 30 * 60 * 1000;
const envKey = 'CODEX_GATEWAY_API_KEY';
const secretKey = (endpoint: string) => `nineRouterKey:${endpoint}`;
const defaultConnection: Connection = { endpoint: '', routes: [] };

export function createDelegation(context: vscode.ExtensionContext) {
  const getConnection = () => context.globalState.get(stateKey, defaultConnection);
  const resolveRoute = (connection: Connection, alias: string) => {
    if (connection.paused) throw new Error('Resume Connector routing in the Model Gateway sidebar first.');
    const route = connection.routes.find((item) => item.alias === alias && !item.disabled);
    if (!route) throw new Error('The route is unknown or disabled. Call list_routes to see enabled aliases.');
    return route;
  };
  return {
    list() {
      const { paused, routes } = getConnection();
      return { paused: Boolean(paused), routes: paused ? [] : routes.filter((route) => !route.disabled).map(({ alias, model }) => ({ alias, model })) };
    },
    async run(alias: string, task: string, contextText: string | undefined, signal: AbortSignal) {
      const connection = getConnection();
      resolveRoute(connection, alias);
      const apiKey = await context.secrets.get(secretKey(connection.endpoint));
      const latest = getConnection();
      if (latest.endpoint !== connection.endpoint) throw new Error('The gateway changed. List the routes again before retrying.');
      const { model } = resolveRoute(latest, alias);
      const prompt = contextText ? `Task:\n${task}\n\nContext:\n${contextText}` : task;
      const result = await streamGateway({ endpoint: baseUrl(latest.endpoint), model, apiKey, protocol: 'responses', prompt, signal });
      return { alias, requestedModel: model, ...result };
    },
  };
}

export async function showDocument(language: string, content: string) {
  const document = await vscode.workspace.openTextDocument({ language, content });
  await vscode.window.showTextDocument(document);
}

async function setEndpoint(context: vscode.ExtensionContext, connection: Connection) {
  const endpoint = await vscode.window.showInputBox({
    title: 'Model gateway base URL', value: connection.endpoint,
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
  await context.globalState.update(stateKey, { ...connection, endpoint: normalized, routes: [] });
  return normalized;
}

async function setKey(context: vscode.ExtensionContext, endpoint: string) {
  const key = await vscode.window.showInputBox({
    title: `Gateway API key for ${new URL(endpoint).host}`, password: true, ignoreFocusOut: true,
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
  const models = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Loading gateway models…' },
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
      title: 'Add Model Route · 1 of 3 — Cursor reference', matchOnDescription: true,
      placeHolder: 'To change a mapped model, select its existing route in the sidebar',
    });
    if (!picked) return;
    if (picked.id) source = { id: picked.id, label: picked.label };
  }
  const alias = await vscode.window.showInputBox({
    title: existing ? 'Edit Route · 1 of 2 — Alias' : 'Add Model Route · 2 of 3 — Alias', placeHolder: 'router-codex',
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
    vscode.window.showWarningMessage(`Could not load gateway models: ${error instanceof Error ? error.message : String(error)}`);
  }
  const matches = matchingTargets(source, catalog);
  const selected = await vscode.window.showQuickPick<vscode.QuickPickItem & { model?: string }>([
    ...matches.map((id) => ({ label: id, model: id, description: 'Matching model name' })),
    { label: 'Enter a model ID or combo manually' },
    ...catalog.filter((id) => !matches.includes(id)).map((id) => ({ label: id, model: id })),
  ], { title: existing ? 'Edit Route · 2 of 2 — Gateway target' : 'Add Model Route · 3 of 3 — Gateway target', placeHolder: 'Search for a model ID or alias' });
  if (!selected) return;
  const target = selected.model ?? await vscode.window.showInputBox({
    title: 'Gateway target model ID or alias',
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
  const updated = { ...existing, alias: aliasId, model: target.trim(), ...(source ? { source } : {}) };
  const position = existing ? connection.routes.findIndex((route) => route.alias === existing.alias) : routes.length;
  routes.splice(position, 0, updated);
  await context.globalState.update(stateKey, { ...connection, routes });
}

async function useRoute(context: vscode.ExtensionContext, connection: Connection, apiKey: string | undefined, route: Route, requestedAction?: string) {
  const actions = { edit: 'Edit route', test: 'Test Responses stream', codex: 'Generate Codex configuration', native: 'Show native Cursor alias setup', remove: 'Remove saved route', toggle: route.disabled ? 'Enable route' : 'Disable route' };
  const paused = connection.paused || route.disabled;
  const gatewayActions = [actions.test, actions.codex, actions.native];
  const choices = Object.values(actions).filter((action) => !paused || !gatewayActions.includes(action));
  const action = requestedAction
    ? Object.entries(actions).find(([id]) => id === requestedAction)?.[1]
    : await vscode.window.showQuickPick(choices, { placeHolder: `${route.alias} → ${route.model}` });
  if (action && paused && gatewayActions.includes(action)) {
    vscode.window.showWarningMessage(connection.paused ? 'Resume Connector routing to use saved routes.' : 'Enable this route first.');
    return;
  }
  switch (action) {
    case actions.toggle:
      await context.globalState.update(stateKey, { ...connection, routes: connection.routes.map((item) => item.alias === route.alias ? { ...item, disabled: !item.disabled } : item) });
      break;
    case actions.test:
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Testing gateway Responses stream…' },
        () => testGateway({ ...connection, model: route.model, protocol: 'responses', apiKey }));
      vscode.window.showInformationMessage(`The gateway streamed text and completion for ${route.model}.`);
      break;
    case actions.codex: {
      const auth = await vscode.window.showQuickPick(['API key via environment variable', 'No authentication'], {
        placeHolder: 'Choose how the Codex process will authenticate to the gateway',
      });
      if (!auth) return;
      await showDocument('toml', `# Merge into the user config opened by Codex Settings → Open config.toml.
# Keep Cursor’s OpenAI BYOK and URL override off for built-in models.
# If API-key auth is enabled, set ${envKey} for the Cursor process before restarting.
# The editor’s saved API key is for Connector requests only.
${codexConfig({ endpoint: connection.endpoint, model: route.model, envKey: auth === 'No authentication' ? '' : envKey })}`);
      break;
    }
    case actions.native:
      await showDocument('plaintext', `Native Cursor custom model: ${route.alias}
Gateway target: ${route.model}

If your gateway supports aliases, configure ${route.alias} there to point to the target. Saving a Connector route does not change gateway configuration.
If you prefer no alias, add the exact gateway target ID directly in Cursor.
Use a separate Cursor user-data directory for BYOK, then run Set Up Cursor Model Picker there. Set the externally reachable, Cursor-compatible base URL and add the custom model explicitly.
The BYOK override does not isolate native Grok or Composer in that same instance.
`);
      break;
    case actions.remove:
      if (await vscode.window.showWarningMessage(`Remove ${route.alias}?`, { modal: true }, 'Remove route') === 'Remove route') {
        await context.globalState.update(stateKey, { ...connection, routes: connection.routes.filter((item) => item.alias !== route.alias) });
      }
      break;
    case actions.edit:
      await saveRoute(context, connection, apiKey, route);
      break;
  }
}

async function toggleRouting(context: vscode.ExtensionContext) {
  const connection = context.globalState.get(stateKey, defaultConnection);
  await context.globalState.update(stateKey, { ...connection, paused: !connection.paused });
}

function showRestoreGuide() {
  return showDocument('markdown', `# Restore your original routing

The Connector switch pauses MCP delegation and saved-route actions. It does not change settings in the official Codex or Cursor clients.

## Codex sidebar and CLI

1. In the official Codex sidebar, open **Codex Settings → Open config.toml**.
2. If you applied Connector settings, restore your previous top-level \`model\` and \`model_provider\` values. If those keys did not exist before, remove the Connector's entries to use Codex defaults. Remove the \`[model_providers.cursor_codex_gateway]\` table if you no longer need it.
3. Reload Cursor and start a new Codex thread. Sign in to the official extension if prompted.

## Cursor native Chat and Agent

If you enabled BYOK for the Connector, turn off **Use OpenAI API Key** and **Override OpenAI Base URL** under **Cursor Settings → Models → API Keys**, then start a new thread with a built-in model. If you already kept BYOK off, Cursor's native routing has not changed.
`);
}

async function connectionActions(context: vscode.ExtensionContext) {
  const connection = context.globalState.get(stateKey, defaultConnection);
  const apiKey = connection.endpoint ? await context.secrets.get(secretKey(connection.endpoint)) : undefined;
  const models = context.globalState.get<CursorModel[]>(catalogKey);
  const gatewayCatalog = context.globalState.get<GatewayCatalog>(gatewayCatalogKey);
  const catalogSize = gatewayCatalog?.endpoint === connection.endpoint ? gatewayCatalog.models.length : undefined;
  const actions = [
    { id: 'base', label: 'Set Base URL', description: connection.endpoint, icon: 'link', run: () => setEndpoint(context, connection) },
    ...(connection.endpoint ? [
      { id: 'key', label: 'Set API Key', description: apiKey ? 'Saved for this URL' : 'No saved key', icon: 'key', run: () => setKey(context, connection.endpoint) },
      { id: 'check', label: 'Check Gateway Connection', icon: 'pulse', run: async () => {
        const catalog = await loadGatewayModels(context, connection, apiKey, true);
        vscode.window.showInformationMessage(`Gateway catalog reachable: ${catalog.length} model IDs.`);
      } },
      { id: 'refreshModels', label: 'Refresh Gateway Models', description: catalogSize === undefined ? 'Not cached yet' : `${catalogSize} cached`, icon: 'refresh', run: async () => {
        const catalog = await loadGatewayModels(context, connection, apiKey, true);
        vscode.window.showInformationMessage(`Gateway catalog updated: ${catalog.length} model IDs.`);
      } },
    ] : []),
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
  const catalog = gatewayCatalog?.endpoint === connection.endpoint
    ? { count: gatewayCatalog.models.length, fetchedAt: gatewayCatalog.fetchedAt, ttl: gatewayCatalogTtl }
    : undefined;
  return { connection, apiKey, actions, catalog, localModelCount: models?.length ?? 0 };
}

async function addRoute(context: vscode.ExtensionContext, connection: Connection, apiKey?: string) {
  if (!connection.endpoint) {
    const endpoint = await setEndpoint(context, connection);
    if (!endpoint) return;
    await saveRoute(context, { ...connection, endpoint, routes: [] }, await context.secrets.get(secretKey(endpoint)));
    return;
  }
  await saveRoute(context, connection, apiKey);
}

async function manageRouter(context: vscode.ExtensionContext) {
  const { connection, apiKey, actions } = await connectionActions(context);
  const menu = [
    { label: connection.paused ? 'Resume Connector Routing' : 'Pause Connector Routing', run: () => toggleRouting(context) },
    { label: 'Restore Original Routing Guide', run: showRestoreGuide },
    ...actions,
    { label: 'Add Model Route', run: () => addRoute(context, connection, apiKey) },
    ...connection.routes.map((route) => ({ label: route.alias, description: `→ ${route.model}`, run: () => useRoute(context, connection, apiKey, route) })),
  ];
  const selection = await vscode.window.showQuickPick(menu, { title: 'Gateway Connection and Model Routes' });
  if (selection) await selection.run();
}

export function createRouterSidebar(context: vscode.ExtensionContext) {
  const refresh = registerDashboard(context, async () => {
    const { connection, apiKey, catalog, localModelCount } = await connectionActions(context);
    return { ...connection, hasKey: Boolean(apiKey), catalog, localModelCount };
  });
  return {
    refresh,
    handlers: {
      toggleRouting: () => toggleRouting(context),
      restoreRouting: showRestoreGuide,
      moveRoute: async (alias: string, target?: string, placement?: string) => {
        const connection = context.globalState.get(stateKey, defaultConnection);
        const source = connection.routes.find((route) => route.alias === alias);
        if (!source || alias === target || (placement !== 'before' && placement !== 'after')) return;
        const routes = connection.routes.filter((route) => route.alias !== alias);
        const index = routes.findIndex((route) => route.alias === target);
        if (index < 0) return;
        routes.splice(index + (placement === 'after' ? 1 : 0), 0, source);
        await context.globalState.update(stateKey, { ...connection, routes });
      },
      open: () => vscode.commands.executeCommand(`${dashboardViewId}.focus`),
      manage: () => manageRouter(context),
      addRoute: async () => {
        const { connection, apiKey } = await connectionActions(context);
        await addRoute(context, connection, apiKey);
      },
      connectionAction: async (id: string) => {
        const { actions } = await connectionActions(context);
        await actions.find((action) => action.id === id)?.run();
      },
      routeAction: async (alias: string, action?: string) => {
        const { connection, apiKey } = await connectionActions(context);
        const route = connection.routes.find((item) => item.alias === alias);
        if (route) await useRoute(context, connection, apiKey, route, action);
      },
    },
  };
}
