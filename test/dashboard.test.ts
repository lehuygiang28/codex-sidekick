import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { setImmediate } from 'node:timers/promises';
import { Window, type HTMLSelectElement, type HTMLTextAreaElement } from 'happy-dom';
import { Dashboard } from '../src/dashboard.js';
import { initDashboard } from '../src/dashboard-client.js';
import { initIdeConfig } from '../src/dashboard-config.js';

test('dashboard connects, filters, delegates and recovers from errors', async ({
  onTestFinished,
}) => {
  const window = new Window({ url: 'https://sidekick.test/' });
  onTestFinished(() => window.close());
  window.document.write(String(Dashboard({ mode: 'Codex CLI', enabled: true })));
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  let response: () => Response = () => new Response(null, { status: 401 });
  const fetchMock = vi.fn<() => Response | Promise<Response>>(() => response());
  vi.stubGlobal('fetch', fetchMock);
  const element = (id: string) => window.document.getElementById(id)!;
  const submit = async (id: string) => {
    element(id).dispatchEvent(new window.Event('submit', { cancelable: true }));
    await setImmediate();
  };
  initDashboard();
  assert.equal(element('endpoint').textContent, 'https://sidekick.test/mcp');
  await submit('connect');
  assert.match(element('status').textContent, /not accepted/);
  response = () => new Response(null, { status: 503 });
  await submit('connect');
  assert.match(element('status').textContent, /Could not load/);
  response = () => {
    throw null;
  };
  await submit('connect');
  assert.equal(element('status').textContent, 'Connection failed.');
  response = () =>
    Response.json({
      models: [
        { id: 'cx/a', name: 'Astra' },
        { id: 'custom', name: 'custom' },
      ],
    });
  await submit('connect');
  assert.match(element('status').textContent, /Connected/);
  assert.match(element('models').textContent, /Astra.*Default.*custom.*Enabled/);
  const check = async () => {
    element('check-catalog').dispatchEvent(new window.Event('click'));
    await setImmediate();
  };
  response = () =>
    Response.json({
      models: [
        { id: 'cx/a', listed: true },
        { id: 'custom', listed: false },
      ],
    });
  await check();
  assert.match(element('models').textContent, /Listed by gateway.*Not listed by gateway/);
  response = () => new Response(null, { status: 502 });
  await check();
  assert.match(element('catalog-status').textContent, /unavailable/);
  assert.doesNotMatch(element('models').textContent, /listed by gateway/i);

  for (const fail of [false, true]) {
    let complete!: () => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve, reject) => {
          complete = () =>
            fail ? reject(new Error('cancelled')) : resolve(Response.json({ models: [] }));
        }),
    );
    element('check-catalog').dispatchEvent(new window.Event('click'));
    response = () => Response.json({ models: [{ id: 'cx/a', name: 'Astra' }] });
    await submit('connect');
    complete();
    await setImmediate();
    assert.equal(element('catalog-status').textContent, '');
  }
  element('filter').setAttribute('value', 'unknown');
  element('filter').dispatchEvent(new window.Event('input'));
  assert.match(element('models').textContent, /No matching routes/);
  response = () => Response.json({ text: 'Done', requestedModel: 'cx/a' });
  await submit('delegate');
  assert.equal(element('answer').textContent, 'Done');
  response = () => Response.json({ error: 'Provider failed' }, { status: 502 });
  await submit('delegate');
  assert.equal(element('feedback').textContent, 'Provider failed');
  response = () => Response.json({});
  await submit('delegate');
  assert.equal(element('feedback').textContent, 'Delegation failed.');
  response = () => {
    throw null;
  };
  await submit('delegate');
  assert.equal(element('feedback').textContent, 'Delegation failed.');
});

test('IDE snippets use the public origin and never copy the dashboard token', async ({
  onTestFinished,
}) => {
  const window = new Window({ url: 'https://sidekick.test/?irrelevant=1' });
  onTestFinished(() => window.close());
  window.document.write(String(Dashboard({ mode: 'Codex CLI', enabled: true })));
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  window.document.getElementById('token')!.setAttribute('value', 'never-copy-this');
  const snippet = window.document.querySelector<HTMLTextAreaElement>('textarea#ide-config')!;
  initIdeConfig();
  assert.equal(
    JSON.parse(snippet.value).mcpServers['codex-sidekick'].url,
    'https://sidekick.test/mcp',
  );
  assert.match(snippet.value, /\$\{env:SIDEKICK_MCP_TOKEN\}/);
  const ide = window.document.querySelector<HTMLSelectElement>('select#ide')!;
  ide.value = 'vscode';
  ide.dispatchEvent(new window.Event('change'));
  assert.equal(JSON.parse(snippet.value).inputs[0].password, true);
  assert.match(snippet.value, /\$\{input:sidekick-token\}/);
  const copy = window.document.getElementById('copy-config')!;
  copy.dispatchEvent(new window.Event('click'));
  await setImmediate();
  assert.deepEqual(writeText.mock.calls, [[snippet.value]]);
  assert.doesNotMatch(snippet.value, /never-copy-this/);
  writeText.mockRejectedValueOnce(new Error('clipboard unavailable'));
  copy.dispatchEvent(new window.Event('click'));
  await setImmediate();
  assert.match(window.document.getElementById('copy-status')!.textContent, /manually/);
});
