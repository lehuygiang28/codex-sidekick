import { useEffect, useState, type DragEvent } from 'react';
import { createRoot } from 'react-dom/client';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ArrowRight, Ellipsis, FileCode, GitBranch, GripVertical, KeyRound, Link2, List, Pencil, Plus, RefreshCw, Search, Settings2, Trash2, Zap } from 'lucide-react';
import type { DashboardState } from '../src/sidebar';
import './dashboard.css';

type Placement = 'before' | 'after';
type Command = { type: 'ready' | 'add' | 'toggleRouting' | 'restoreRouting' } | { type: 'connection'; action: string } | { type: 'route'; action: string; alias: string }
  | { type: 'move'; alias: string; target: string; placement: Placement };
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
        <div className="gateway-name" title={endpoint}>{endpoint ? new URL(endpoint).host : 'No endpoint configured'}</div>
        <div className="gateway-meta" title={`${catalogText} · ${hasKey ? 'API key saved' : 'No API key saved'}`}>
          {catalogText}<span aria-hidden="true"> · </span>{hasKey ? 'Key saved' : 'No key'}
        </div>
      </div>
      <button className="icon-button" aria-label="Refresh models" title="Refresh models" disabled={!endpoint} onClick={() => setup('refreshModels')}><RefreshCw /></button>
      <Menu.Root modal={false}>
        <Menu.Trigger className="icon-button" aria-label="Gateway settings" title="Gateway settings"><Settings2 /></Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className="menu" align="end" sideOffset={6} collisionPadding={8}>
            <Menu.Label className="menu-label">Gateway</Menu.Label>
            <Menu.Item className="menu-item" onSelect={() => setup('base')}><Link2 /> Set Base URL</Menu.Item>
            <Menu.Item className="menu-item" disabled={!endpoint} onSelect={() => setup('key')}><KeyRound /> {hasKey ? 'Replace API key' : 'Set API key'}</Menu.Item>
            <Menu.Item className="menu-item" disabled={!endpoint} onSelect={() => setup('check')}><Zap /> Check connection</Menu.Item>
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

function RouteRow({ route, paused, reorder, previous, next, dragging, setDragging }: {
  route: DashboardState['routes'][number]; reorder: boolean; previous?: string; next?: string;
  paused: boolean; dragging?: string; setDragging: (alias?: string) => void;
}) {
  const { alias, model, source } = route;
  const inactive = paused || !!route.disabled;
  const run = (action: string) => send({ type: 'route', alias, action });
  const [dropSide, setDropSide] = useState<Placement>();
  const move = (source: string, target: string, placement: Placement) => send({ type: 'move', alias: source, target, placement });
  function placement(event: DragEvent<HTMLLIElement>): Placement {
    const row = event.currentTarget.getBoundingClientRect();
    return event.clientY < row.top + row.height / 2 ? 'before' : 'after';
  }
  const acceptDrop = reorder && dragging && dragging !== alias;
  return (
    <li className="route" data-drop={acceptDrop ? dropSide : undefined} data-dragging={dragging === alias || undefined}
      onDragOver={(event) => {
        if (!acceptDrop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropSide(placement(event));
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropSide(undefined);
      }}
      onDrop={(event) => {
        if (!acceptDrop || event.dataTransfer.getData('text/plain') !== dragging) return;
        event.preventDefault();
        move(dragging, alias, placement(event));
        setDropSide(undefined);
        setDragging(undefined);
      }}>
      {reorder ? <span className="drag-handle" draggable title="Drag to reorder" aria-hidden="true"
        onDragStart={(event) => {
          event.dataTransfer.setData('text/plain', alias);
          event.dataTransfer.effectAllowed = 'move';
          const row = event.currentTarget.closest('li');
          if (row) event.dataTransfer.setDragImage(row, 16, 24);
          setDragging(alias);
        }} onDragEnd={() => setDragging(undefined)}><GripVertical /></span>
        : <GitBranch className="route-icon" aria-hidden="true" />}
      <div className="route-text">
        <div className="route-name" title={source ? `${source.label} · ${alias}` : alias}>{source?.label ?? alias}</div>
        <div className="target" data-inactive={inactive || undefined}><ArrowRight aria-hidden="true" /><code title={model}>{model}</code></div>
      </div>
      <div className="route-actions">
        <button className="switch" role="switch" aria-checked={!route.disabled} aria-label={`Enable ${alias}`}
          title={paused ? 'Saved preference · Connector routing paused' : route.disabled ? 'Enable route' : 'Disable route'}
          onClick={() => run('toggle')} />
        <button className="icon-button" aria-label={`Edit ${alias}`} title="Edit route" onClick={() => run('edit')}><Pencil /></button>
        <Menu.Root modal={false}>
          <Menu.Trigger className="icon-button" aria-label={`More actions for ${alias}`} title="More actions"><Ellipsis /></Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className="menu" align="end" sideOffset={6} collisionPadding={8}>
              <Menu.Label className="menu-label">{alias}</Menu.Label>
              <Menu.Item className="menu-item" disabled={inactive} onSelect={() => run('test')}><Zap /> Test stream</Menu.Item>
              <Menu.Item className="menu-item" disabled={inactive} onSelect={() => run('codex')}><FileCode /> Generate Codex config</Menu.Item>
              <Menu.Item className="menu-item" disabled={inactive} onSelect={() => run('native')}><GitBranch /> Cursor alias setup</Menu.Item>
              {reorder && <>
                <Menu.Separator className="menu-divider" />
                <Menu.Item className="menu-item" disabled={!previous} onSelect={() => previous && move(alias, previous, 'before')}>Move up</Menu.Item>
                <Menu.Item className="menu-item" disabled={!next} onSelect={() => next && move(alias, next, 'after')}>Move down</Menu.Item>
              </>}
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
  const [dragging, setDragging] = useState<string>();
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
  const reorder = !search && visible.length > 1;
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
        <div className="routing-control">
          <span>Connector routing {state.paused ? 'paused' : 'enabled'}</span>
          <button className="switch" role="switch" aria-label="Enable Connector routing" aria-checked={!state.paused}
            onClick={() => send({ type: 'toggleRouting' })} />
          <button className="restore-link" onClick={() => send({ type: 'restoreRouting' })}>Restore native settings</button>
        </div>
        {state.routes.length > 0 && <label className="filter"><Search aria-hidden="true" /><input type="search" aria-label="Filter routes" placeholder="Filter routes…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
        {search && (state.routes.length > 1) && <p className="filter-hint">Clear the filter to reorder routes.</p>}
        {visible.length > 0 && <ul aria-label="Saved routes">{visible.map((route, index) => <RouteRow key={route.alias} route={route} paused={!!state.paused}
          reorder={reorder} previous={visible[index - 1]?.alias} next={visible[index + 1]?.alias} dragging={dragging} setDragging={setDragging} />)}</ul>}
        {visible.length === 0 && <div className="empty" role="status">
          <GitBranch aria-hidden="true" />
          <strong>{state.routes.length ? 'No matching routes' : 'No routes yet'}</strong>
          {state.routes.length ? <button onClick={() => setQuery('')}>Clear filter</button> : <p>Add a route to pair a Cursor reference or custom alias with a gateway model.</p>}
        </div>}
      </>}
    </main>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<Dashboard />);
