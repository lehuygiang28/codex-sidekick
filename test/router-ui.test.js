const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const Module = require('node:module');
const test = require('node:test');

test('connector UI saves endpoint-scoped key and mapping, tests target, and generates secret-free Codex TOML', async (t) => {
  const requests = [];
  const server = createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    requests.push([request.url, request.headers.authorization, raw && JSON.parse(raw).model]);
    if (request.url === '/v1/models') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data: [{ id: 'cx/test-codex' }] }));
      return;
    }
    response.setHeader('Content-Type', 'text/event-stream');
    response.end('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed"}\n\n');
  });
  t.after(() => server.close());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
  const picks = [];
  const inputs = [];
  const documents = [];
  let provider;
  const messages = [];
  const commands = [];
  let receive;
  const disposable = { dispose() {} };
  const view = {
    visible: true,
    onDidChangeVisibility() { return disposable; },
    onDidDispose() { return disposable; },
    webview: {
      cspSource: 'https://extension.invalid',
      asWebviewUri: (uri) => uri,
      onDidReceiveMessage(listener) { receive = listener; return disposable; },
      async postMessage(message) { messages.push(message); },
    },
  };
  const vscode = {
    Uri: { joinPath: (...parts) => parts.join('/') },
    ProgressLocation: { Notification: 15 },
    commands: { async executeCommand(...args) { commands.push(args); } },
    window: {
      registerWebviewViewProvider(id, value) { assert.equal(id, 'cursorCodex.dashboard'); provider = value; },
      async showQuickPick(items) {
        const label = picks.shift();
        if (typeof label === 'function') return label(items);
        const choice = items.find((item) => (item.label ?? item) === label);
        assert.ok(choice, `missing picker option: ${label}`);
        return choice;
      },
      async showInputBox(options) {
        const value = inputs.shift();
        assert.equal(options.validateInput(value), undefined);
        if (options.title.includes('API key')) assert.equal(options.password, true);
        return value;
      },
      async showTextDocument(document) { documents.push(document); },
      async showInformationMessage() {},
      async showWarningMessage(_message, options, action) { if (options) assert.equal(options.modal, true); return action; },
      async withProgress(_options, fn) { return fn(); },
    },
    workspace: { async openTextDocument(document) { return document; } },
  };
  const load = Module._load;
  Module._load = function (name, ...args) {
    return name === 'vscode' ? vscode : load.call(this, name, ...args);
  };
  let createRouterSidebar;
  try {
    ({ createRouterSidebar } = require('../dist/test/router-ui'));
  } finally {
    Module._load = load;
  }
  const state = new Map();
  const secrets = new Map();
  const context = {
    subscriptions: [],
    extensionUri: 'file:///extension',
    globalState: { get: (key, fallback) => state.get(key) ?? fallback, update: (key, value) => state.set(key, value) },
    secrets: { get: (key) => secrets.get(key), store: (key, value) => secrets.set(key, value) },
  };
  const { handlers } = createRouterSidebar(context);
  provider.resolveWebviewView(view);
  assert.match(view.webview.html, /default-src 'none'/);
  assert.match(view.webview.html, /dashboard\.js/);
  const dashboard = async () => {
    await receive({ type: 'ready' });
    return messages.at(-1).state;
  };
  assert.deepEqual((await dashboard()).routes, []);
  assert.equal((await dashboard()).endpoint, '');
  await handlers.connectionAction('refreshModels');
  assert.deepEqual(requests, []);
  await receive({ type: 'route', alias: 'router-gpt-6-2-astra', action: 'edit' });
  await receive({ type: 'route', alias: 'router-gpt-6-2-astra', action: 'unknown' });
  assert.deepEqual(commands, [['cursorCodex.routeAction', 'router-gpt-6-2-astra', 'edit']]);
  inputs.push(endpoint);
  await handlers.connectionAction('base');
  inputs.push('fixture-credential');
  await handlers.connectionAction('key');
  inputs.push('My Cursor Model, gpt-6.2-astra');
  await handlers.connectionAction('catalog');
  assert.equal((await dashboard()).localModelCount, 2);
  picks.push('gpt-6.2-astra', 'cx/test-codex'); inputs.push('router-gpt-6-2-astra');
  await handlers.addRoute();
  const [route] = (await dashboard()).routes;
  assert.equal(route.source.label, 'gpt-6.2-astra');
  assert.equal(route.model, 'cx/test-codex');
  picks.push('Test Responses stream');
  await handlers.routeAction(route.alias);
  picks.push('Generate Codex configuration', 'API key via environment variable');
  await handlers.routeAction(route.alias);

  assert.deepEqual(requests, [['/v1/models', 'Bearer fixture-credential', ''], ['/v1/responses', 'Bearer fixture-credential', 'cx/test-codex']]);
  assert.deepEqual([...secrets.keys()], [`nineRouterKey:${endpoint}`]);
  assert.doesNotMatch(JSON.stringify([...state.values(), ...documents, ...messages]), /fixture-credential/);
  assert.match(documents[0].content, /model = "cx\/test-codex"/);
  assert.match(documents[0].content, /env_key = "CODEX_GATEWAY_API_KEY"/);

  // Create a new sidebar instance to verify the cache survives extension activation.
  const reopened = createRouterSidebar(context).handlers;
  picks.push((items) => {
    assert.ok(!items.some(({ label }) => /gpt[ -]6\.2[ -]astra/i.test(label)));
    return items.find(({ label }) => label === 'My Cursor Model');
  }, 'cx/test-codex'); inputs.push('router-second');
  await reopened.addRoute();
  assert.equal(requests.filter(([url]) => url === '/v1/models').length, 1);

  await receive({ type: 'move', alias: 'router-second', target: route.alias, placement: 'before' });
  assert.deepEqual(commands.at(-1), ['cursorCodex.moveRoute', 'router-second', route.alias, 'before']);
  await reopened.moveRoute(route.alias, 'router-second', 'after');
  await reopened.moveRoute(route.alias, 'missing', 'before');
  assert.deepEqual((await dashboard()).routes.map(({ alias }) => alias), ['router-second', route.alias]);
  await reopened.routeAction(route.alias, 'toggle');
  assert.equal((await dashboard()).routes.find(({ alias }) => alias === route.alias).disabled, true);
  await reopened.toggleRouting();
  assert.equal((await dashboard()).paused, true);
  await reopened.routeAction('router-second', 'test');
  await reopened.toggleRouting();
  await reopened.routeAction(route.alias, 'test');
  assert.equal(requests.filter(([url]) => url === '/v1/responses').length, 1);
  assert.equal((await dashboard()).paused, false);

  picks.push('Enter a model ID or combo manually');
  inputs.push(route.alias, 'astra-combo');
  await reopened.routeAction(route.alias, 'edit');
  const edited = (await dashboard()).routes.filter(({ alias }) => alias === route.alias);
  assert.equal(edited.length, 1);
  assert.equal(edited[0].model, 'astra-combo');
  assert.equal(edited[0].disabled, true);
  await reopened.moveRoute(route.alias, 'router-second', 'before');
  picks.push('Enter a model ID or combo manually');
  inputs.push(route.alias, 'astra-combo');
  await reopened.routeAction(route.alias, 'edit');
  assert.deepEqual((await dashboard()).routes.map(({ alias }) => alias), [route.alias, 'router-second']);
  await reopened.routeAction(route.alias, 'remove');
  assert.ok(!(await dashboard()).routes.some(({ alias }) => alias === route.alias));

  await reopened.connectionAction('refreshModels');
  assert.equal(requests.filter(([url]) => url === '/v1/models').length, 2);

  inputs.push('fixture-new-key');
  await reopened.connectionAction('key');
  picks.push('gpt-6.2-astra', 'cx/test-codex'); inputs.push(route.alias);
  await reopened.addRoute();
  assert.equal(requests.filter(([url]) => url === '/v1/models').length, 3);
  assert.equal(requests.at(-1)[1], 'Bearer fixture-new-key');
  t.diagnostic('Two route creations reused one GET /v1/models; manual refresh and key change each fetched once.');
});
