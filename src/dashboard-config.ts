export function initIdeConfig() {
  const ide = document.querySelector<HTMLSelectElement>('#ide')!;
  const snippet = document.querySelector<HTMLTextAreaElement>('#ide-config')!;
  const status = document.querySelector<HTMLElement>('#copy-status')!;
  const url = new URL('/mcp', location.origin).href;

  function showConfig() {
    const config =
      ide.value === 'cursor'
        ? {
            mcpServers: {
              'codex-sidekick': {
                url,
                headers: { Authorization: 'Bearer ${env:SIDEKICK_MCP_TOKEN}' },
              },
            },
          }
        : {
            inputs: [
              {
                type: 'promptString',
                id: 'sidekick-token',
                description: 'Sidekick MCP token',
                password: true,
              },
            ],
            servers: {
              'codex-sidekick': {
                type: 'http',
                url,
                headers: { Authorization: 'Bearer ${input:sidekick-token}' },
              },
            },
          };
    snippet.value = JSON.stringify(config, null, 2);
    status.textContent = '';
  }

  ide.addEventListener('change', showConfig);
  document.getElementById('copy-config')!.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(snippet.value);
      status.textContent = 'Configuration copied.';
    } catch {
      snippet.select();
      status.textContent = 'Clipboard unavailable. Copy the selected text manually.';
    }
  });
  showConfig();
}
