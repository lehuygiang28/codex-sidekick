export function initDashboard() {
  const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const input = element<HTMLInputElement>('token');
  const filter = element<HTMLInputElement>('filter');
  const select = element<HTMLSelectElement>('model');
  const task = element<HTMLTextAreaElement>('task');
  const run = element<HTMLButtonElement>('run');
  const list = element('models');
  const status = element('status');
  const feedback = element('feedback');
  const answer = element('answer');
  const checkCatalog = element<HTMLButtonElement>('check-catalog');
  const catalogStatus = element('catalog-status');
  element('endpoint').textContent = new URL('/mcp', location.href).href;
  let token = '';
  let models: { id: string; name: string }[] = [];
  let catalog = new Map<string, boolean>();
  let catalogRequest: AbortController | undefined;

  function showRoutes() {
    const query = filter.value.trim().toLowerCase();
    const rows = models
      .filter(({ id, name }) => `${name} ${id}`.toLowerCase().includes(query))
      .map(({ id, name }) => {
        const row = document.createElement('li');
        const details = document.createElement('div');
        const label = document.createElement('strong');
        const code = document.createElement('code');
        const badge = document.createElement('span');
        label.textContent = name;
        code.textContent = id;
        if (name !== id) details.append(label, document.createElement('br'));
        details.append(code);
        if (catalog.has(id)) {
          const availability = document.createElement('small');
          availability.textContent = catalog.get(id)
            ? 'Listed by gateway'
            : 'Not listed by gateway';
          details.append(document.createElement('br'), availability);
        }
        badge.className = 'badge';
        badge.textContent = id === models[0]?.id ? 'Default' : 'Enabled';
        row.append(details, badge);
        return row;
      });
    list.replaceChildren(...rows);
    if (!rows.length) {
      const empty = document.createElement('li');
      empty.textContent = models.length ? 'No matching routes.' : 'No enabled routes loaded.';
      list.append(empty);
    }
  }
  filter.addEventListener('input', showRoutes);
  checkCatalog.addEventListener('click', async () => {
    const request = new AbortController();
    catalogRequest = request;
    checkCatalog.disabled = true;
    catalogStatus.textContent = 'Checking gateway catalog…';
    try {
      const reply = await fetch('/api/models/catalog', {
        headers: { Authorization: `Bearer ${token}` },
        signal: request.signal,
      });
      if (!reply.ok) throw new Error('Catalog unavailable');
      const result = (await reply.json()) as { models: { id: string; listed: boolean }[] };
      if (request.signal.aborted) return;
      catalog = new Map(result.models.map(({ id, listed }) => [id, listed]));
      catalogStatus.textContent = 'Catalog checked. Use test delegation to verify model access.';
    } catch {
      if (request.signal.aborted) return;
      catalog.clear();
      catalogStatus.textContent = 'Gateway catalog unavailable. Configured routes remain enabled.';
    } finally {
      if (!request.signal.aborted) {
        catalogRequest = undefined;
        checkCatalog.disabled = false;
        showRoutes();
      }
    }
  });
  element<HTMLFormElement>('connect').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = (event.currentTarget as HTMLFormElement).querySelector('button')!;
    button.disabled = true;
    catalogRequest?.abort();
    catalogRequest = undefined;
    catalog.clear();
    catalogStatus.textContent = '';
    checkCatalog.disabled = true;
    status.textContent = 'Connecting…';
    try {
      const reply = await fetch('/api/models', {
        headers: { Authorization: `Bearer ${input.value.trim()}` },
      });
      if (!reply.ok)
        throw new Error(
          reply.status === 401 ? 'Token was not accepted.' : 'Could not load model routes.',
        );
      ({ models } = (await reply.json()) as { models: typeof models });
      token = input.value.trim();
      input.value = '';
      status.textContent = 'Connected. Token is kept in this tab only.';
    } catch (error) {
      models = [];
      token = '';
      status.textContent = error instanceof Error ? error.message : 'Connection failed.';
    } finally {
      button.disabled = false;
      element('count').textContent = String(models.length);
      select.replaceChildren(
        ...models.map(({ id, name }) => {
          const option = document.createElement('option');
          option.value = id;
          option.textContent = name;
          return option;
        }),
      );
      for (const control of [filter, select, task, run]) control.disabled = !models.length;
      checkCatalog.disabled = !models.length;
      showRoutes();
    }
  });
  element<HTMLFormElement>('delegate').addEventListener('submit', async (event) => {
    event.preventDefault();
    run.disabled = true;
    answer.hidden = true;
    feedback.textContent = 'Delegating…';
    try {
      const reply = await fetch('/api/delegate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ model: select.value, task: task.value }),
      });
      const result = (await reply.json()) as {
        text?: string;
        error?: string;
        requestedModel?: string;
      };
      if (!reply.ok || !result.text) throw new Error(result.error ?? 'Delegation failed.');
      answer.textContent = result.text;
      answer.hidden = false;
      feedback.textContent = `Completed · ${result.requestedModel}`;
    } catch (error) {
      feedback.textContent = error instanceof Error ? error.message : 'Delegation failed.';
    } finally {
      run.disabled = !models.length;
    }
  });
}

export const dashboardScript = `(${initDashboard.toString()})();`;
