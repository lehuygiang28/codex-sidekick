import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ArrowRight, Ellipsis, FileCode, GitBranch, KeyRound, Link2, List, Pencil, Plus, RefreshCw, Search, Settings2, Trash2, Zap } from 'lucide-react';
import type { DashboardState } from '../src/sidebar';
import './dashboard.css';

type Command = { type: 'ready' | 'add' } | { type: 'connection'; action: string } | { type: 'route'; action: string; alias: string };
declare function acquireVsCodeApi(): { postMessage(command: Command): void };

const { postMessage: send } = acquireVsCodeApi();

function Gateway({ state }: { state: DashboardState }) {
  const [expired, setExpired] = useState(false);
  const { catalog, endpoint, hasKey, localModelCount } = state;
  useEffect(() => {
    const remaining = catalog ? catalog.fetchedAt + catalog.ttl - Date.now() : 0;
    setExpired(remaining <= 0);
    if (remaining > 0) {
      const timer = setTimeout(() => setExpired(true), remaining);
      return () => clearTimeout(timer);
    }
  }, [catalog]);
  const setup = (action: string) => send({ type: 'connection', action });
  const catalogText = catalog ? `${catalog.count} models${expired ? ' · expired' : ''}` : 'No cached models';
  return (
    <section className="gateway" aria-label="Gateway connection">
      <div className="gateway-mark"><Link2 /></div>
      <div className="gateway-text">
        <div className="gateway-name" title={endpoint}>{new URL(endpoint).host}</div>
        <div className="gateway-meta" title={`${catalogText} · ${hasKey ? 'API key saved' : 'No API key saved'}`}>
          {catalogText}<span aria-hidden="true"> · </span>{hasKey ? 'Key saved' : 'No key'}
        </div>
      </div>
      <button className="icon-button" aria-label="Refresh models" title="Refresh models" onClick={() => setup('refreshModels')}><RefreshCw /></button>
      <Menu.Root modal={false}>
        <Menu.Trigger className="icon-button" aria-label="Gateway settings" title="Gateway settings"><Settings2 /></Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className="menu" align="end" sideOffset={6} collisionPadding={8}>
            <Menu.Label className="menu-label">Gateway</Menu.Label>
            <Menu.Item className="menu-item" onSelect={() => setup('base')}><Link2 /> Edit URL</Menu.Item>
            <Menu.Item className="menu-item" onSelect={() => setup('key')}><KeyRound /> {hasKey ? 'Replace API key' : 'Set API key'}</Menu.Item>
            <Menu.Item className="menu-item" onSelect={() => setup('check')}><Zap /> Check connection</Menu.Item>
            <Menu.Separator className="menu-divider" />
            <Menu.Label className="menu-label">Cursor references</Menu.Label>
            <Menu.Item className="menu-item" onSelect={() => setup('catalog')}><List /> Edit My Cursor Models</Menu.Item>
            {localModelCount > 0 && <Menu.Item className="menu-item" onSelect={() => setup('resetCatalog')}><Trash2 /> Clear local list</Menu.Item>}
            {hasKey && <><Menu.Separator className="menu-divider" /><Menu.Item className="menu-item danger" onSelect={() => setup('removeKey')}><Trash2 /> Remove API key</Menu.Item></>}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </section>
  );
}

function RouteRow({ route }: { route: DashboardState['routes'][number] }) {
  const { alias, model, source } = route;
  const run = (action: string) => send({ type: 'route', alias, action });
  return (
    <li className="route">
      <GitBranch className="route-icon" aria-hidden="true" />
      <div className="route-text">
        <div className="route-name" title={source ? `${source.label} · ${alias}` : alias}>{source?.label ?? alias}</div>
        <div className="target"><ArrowRight aria-hidden="true" /><code title={model}>{model}</code></div>
      </div>
      <div className="route-actions">
        <button className="icon-button" aria-label={`Edit ${alias}`} title="Edit route" onClick={() => run('edit')}><Pencil /></button>
        <Menu.Root modal={false}>
          <Menu.Trigger className="icon-button" aria-label={`More actions for ${alias}`} title="More actions"><Ellipsis /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className="menu" align="end" sideOffset={6} collisionPadding={8}>
              <Menu.Label className="menu-label">{alias}</Menu.Label>
              <Menu.Item className="menu-item" onSelect={() => run('test')}><Zap /> Test stream</Menu.Item>
              <Menu.Item className="menu-item" onSelect={() => run('codex')}><FileCode /> Generate Codex config</Menu.Item>
              <Menu.Item className="menu-item" onSelect={() => run('native')}><GitBranch /> Cursor alias setup</Menu.Item>
              <Menu.Separator className="menu-divider" />
              <Menu.Item className="menu-item danger" onSelect={() => run('remove')}><Trash2 /> Remove route</Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </li>
  );
}

function Dashboard() {
  const [state, setState] = useState<DashboardState>();
  const [unavailable, setUnavailable] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    function receive({ data }: MessageEvent<{ type: string; state?: DashboardState }>) {
      if (data.type === 'state' && data.state) {
        setState(data.state);
        setUnavailable(false);
      } else if (data.type === 'unavailable') {
        setUnavailable(true);
      }
    }
    window.addEventListener('message', receive);
    send({ type: 'ready' });
    return () => window.removeEventListener('message', receive);
  }, []);

  const search = query.trim().toLowerCase();
  const visible = state?.routes.filter(({ alias, model, source }) => [alias, model, source?.label ?? ''].some((text) => text.toLowerCase().includes(search))) ?? [];
  return (
    <main>
      <header>
        <div className="title"><h1>Model routes</h1>{state && <span className="count" aria-label={`${state.routes.length} routes`}>{state.routes.length}</span>}</div>
        {state && <button className="primary" onClick={() => send({ type: 'add' })}><Plus /> Add route</button>}
      </header>
      {unavailable && <div className="notice" role="status">Could not read saved settings. <button onClick={() => send({ type: 'ready' })}>Retry</button></div>}
      {!state && !unavailable && <p className="loading" role="status">Loading model routes…</p>}
      {state && <>
        <Gateway state={state} />
        {state.routes.length > 0 && <label className="filter"><Search aria-hidden="true" /><input type="search" aria-label="Filter routes" placeholder="Filter routes…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
        {visible.length > 0 && <ul aria-label="Saved routes">{visible.map((route) => <RouteRow key={route.alias} route={route} />)}</ul>}
        {visible.length === 0 && <div className="empty" role="status">
          <GitBranch aria-hidden="true" />
          <strong>{state.routes.length ? 'No matching routes' : 'No routes yet'}</strong>
          {state.routes.length ? <button onClick={() => setQuery('')}>Clear filter</button> : <p>Add a route to pair a Cursor reference or custom alias with a 9Router model.</p>}
        </div>}
      </>}
    </main>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<Dashboard />);
