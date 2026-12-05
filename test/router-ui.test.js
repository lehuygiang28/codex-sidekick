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
  const providers = new Map();
  const vscode = {
    EventEmitter: class { event() {} fire() {} },
    TreeItem: class { constructor(label) { this.label = label; } },
    ThemeIcon: class { constructor(id) { this.id = id; } },
    ProgressLocation: { Notification: 15 },
    window: {
      registerTreeDataProvider(id, provider) { providers.set(id, provider); },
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
    ({ createRouterSidebar } = require('../dist/router-ui'));
  } finally {
    Module._load = load;
  }
  const state = new Map();
  const secrets = new Map();
  const context = {
    subscriptions: [],
    globalState: { get: (key, fallback) => state.get(key) ?? fallback, update: (key, value) => state.set(key, value) },
    secrets: { get: (key) => secrets.get(key), store: (key, value) => secrets.set(key, value) },
  };
  const { handlers } = createRouterSidebar(context);
  const connection = providers.get('cursorCodex.connection');
  const routes = providers.get('cursorCodex.routes');
  assert.equal(routes.getChildren()[0].command.command, 'cursorCodex.addRoute');
  inputs.push(endpoint);
  await handlers.connectionAction((await connection.getChildren())[0].command.arguments[0]);
  inputs.push('fixture-credential');
  await handlers.connectionAction('key');
  inputs.push('My Cursor Model, gpt-6.2-astra');
  await handlers.connectionAction('catalog');
  assert.equal((await connection.getChildren()).find((item) => item.label === 'Edit My Cursor Models').description, '2 local models');
  picks.push('gpt-6.2-astra', 'cx/test-codex'); inputs.push('router-gpt-6-2-astra');
  await handlers.addRoute();
  const route = routes.getChildren()[0];
  assert.match(route.tooltip, /Cursor reference: gpt-6\.2-astra/);
  assert.equal(route.description, 'gpt-6.2-astra → cx/test-codex');
  picks.push('Test Responses stream');
  await handlers.routeAction(route.id);
  picks.push('Generate Codex configuration', 'API key via environment variable');
  await handlers.routeAction(route.id);

  assert.deepEqual(requests, [['/v1/models', 'Bearer fixture-credential', ''], ['/v1/responses', 'Bearer fixture-credential', 'cx/test-codex']]);
  assert.deepEqual([...secrets.keys()], [`nineRouterKey:${endpoint}`]);
  assert.doesNotMatch(JSON.stringify([...state.values(), ...documents]), /fixture-credential/);
  assert.match(documents[0].content, /model = "cx\/test-codex"/);
  assert.match(documents[0].content, /env_key = "NINE_ROUTER_API_KEY"/);

  // Create a new sidebar instance to verify the cache survives extension activation.
  const reopened = createRouterSidebar(context).handlers;
  picks.push((items) => {
    assert.ok(!items.some(({ label }) => /gpt[ -]6\.2[ -]astra/i.test(label)));
    return items.find(({ label }) => label === 'My Cursor Model');
  }, 'cx/test-codex'); inputs.push('router-second');
  await reopened.addRoute();
  assert.equal(requests.filter(([url]) => url === '/v1/models').length, 1);

  picks.push('Edit route', 'Enter a model ID or combo manually');
  inputs.push(route.id, 'astra-combo');
  await reopened.routeAction(route.id);
  assert.equal(routes.getChildren().filter(({ id }) => id === route.id).length, 1);
  assert.equal(routes.getChildren().find(({ id }) => id === route.id).description, 'gpt-6.2-astra → astra-combo');
  picks.push('Remove saved route');
  await reopened.routeAction(route.id);
  assert.ok(!routes.getChildren().some(({ id }) => id === route.id));

  await reopened.connectionAction('refreshModels');
  assert.equal(requests.filter(([url]) => url === '/v1/models').length, 2);

  inputs.push('fixture-new-key');
  await reopened.connectionAction('key');
  picks.push('gpt-6.2-astra', 'cx/test-codex'); inputs.push(route.id);
  await reopened.addRoute();
  assert.equal(requests.filter(([url]) => url === '/v1/models').length, 3);
  assert.equal(requests.at(-1)[1], 'Bearer fixture-new-key');
  t.diagnostic('Two route creations reused one GET /v1/models; manual refresh and key change each fetched once.');
});
