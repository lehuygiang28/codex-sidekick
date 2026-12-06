export function Dashboard({ mode, enabled }: { mode: string; enabled: boolean }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Codex Sidekick · Model routes</title>
        <link rel="stylesheet" href="/dashboard.css" />
        <script src="/dashboard.js" defer></script>
      </head>
      <body>
        <header>
          <div class="shell top">
            <span class="mark" aria-hidden="true">
              ›_
            </span>
            <strong>Codex Sidekick</strong>
            <span class="badge">{mode}</span>
          </div>
        </header>
        <main class="shell">
          <div class="eyebrow">DELEGATION DASHBOARD</div>
          <h1>Model routes</h1>
          <p class="lede">Connect your IDE or send a test task to an enabled model.</p>
          <div class="grid">
            <section class="panel" aria-labelledby="connection">
              <h2 id="connection">MCP connection</h2>
              <p>
                <code id="endpoint">/mcp</code>
              </p>
              <form id="connect">
                <label for="token">Sidekick token</label>
                <div class="controls">
                  <input
                    id="token"
                    type="password"
                    autocomplete="off"
                    required
                    placeholder="Paste your MCP token"
                    disabled={!enabled}
                  />
                  <button disabled={!enabled}>Connect</button>
                </div>
              </form>
              <p id="status" role="status">
                {enabled ? 'Connect to load the enabled models.' : 'Remote delegation is disabled.'}
              </p>
              <details>
                <summary>IDE configuration</summary>
                <label for="ide">Editor</label>
                <select id="ide">
                  <option value="cursor">Cursor</option>
                  <option value="vscode">VS Code</option>
                </select>
                <label for="ide-config">MCP configuration</label>
                <textarea id="ide-config" rows={8} readonly></textarea>
                <button id="copy-config" type="button">
                  Copy config
                </button>
                <p id="copy-status" role="status"></p>
              </details>
            </section>
            <section class="panel routes" aria-labelledby="routes">
              <div class="heading">
                <h2 id="routes">Enabled models</h2>
                <span id="count" class="badge">
                  —
                </span>
              </div>
              <label for="filter" class="sr">
                Filter routes
              </label>
              <input id="filter" placeholder="Filter model IDs" disabled />
              <button id="check-catalog" type="button" disabled>
                Check gateway catalog
              </button>
              <p id="catalog-status" role="status"></p>
              <ul id="models">
                <li class="muted">Connect to see model routes.</li>
              </ul>
            </section>
            <section class="panel test" aria-labelledby="test">
              <h2 id="test">Test delegation</h2>
              <form id="delegate">
                <label for="model">Model</label>
                <select id="model" disabled></select>
                <label for="task">Task and context</label>
                <textarea
                  id="task"
                  rows={4}
                  maxlength={48000}
                  required
                  placeholder="Paste a diff or ask a focused question…"
                  disabled
                ></textarea>
                <button id="run" disabled>
                  Run delegation
                </button>
              </form>
              <p id="feedback" role="status"></p>
              <pre id="answer" hidden tabindex={0}></pre>
            </section>
          </div>
        </main>
      </body>
    </html>
  );
}
