import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { Window } from 'happy-dom';
import { Dashboard } from '../src/dashboard.js';
import { initDashboard } from '../src/dashboard-client.js';

test('dashboard connects, filters, delegates and recovers from errors', async (t) => {
  const window = new Window({ url: 'https://sidekick.test/' });
  t.after(() => window.close());
  window.document.write(String(Dashboard({ mode: 'Codex CLI', enabled: true })));
  const globals = globalThis as Record<string, unknown>;
  globals.document = window.document;
  globals.location = window.location;
  t.after(() => {
    delete globals.document;
    delete globals.location;
  });
  let response: () => Response = () => new Response(null, { status: 401 });
  t.mock.method(globalThis, 'fetch', () => response());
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
