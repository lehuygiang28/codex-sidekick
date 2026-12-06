import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcp } from './mcp.js';
import { models } from './worker.js';

const bodyLimit = 320 * 1024;
const digest = value => createHash('sha256').update(value).digest();

export async function listen() {
  const { SIDEKICK_HTTP_ENABLED, SIDEKICK_MCP_TOKEN, SIDEKICK_PROVIDER_URL, SIDEKICK_PROVIDER_API_KEY } = process.env;
  if (SIDEKICK_HTTP_ENABLED !== 'true') throw new Error('HTTP MCP is disabled. Set SIDEKICK_HTTP_ENABLED=true to enable it.');
  if (!/^[A-Za-z0-9._~-]{32,}$/.test(SIDEKICK_MCP_TOKEN ?? '')) {
    throw new Error('Set SIDEKICK_MCP_TOKEN to a random token of at least 32 characters.');
  }
  if (!SIDEKICK_PROVIDER_API_KEY?.trim() || SIDEKICK_PROVIDER_API_KEY === SIDEKICK_MCP_TOKEN) {
    throw new Error('Set SIDEKICK_PROVIDER_API_KEY separately from the MCP token.');
  }
  const provider = URL.parse(SIDEKICK_PROVIDER_URL ?? '');
  if (!provider || !['https:', 'http:'].includes(provider.protocol) || provider.username || provider.password || provider.search || provider.hash) {
    throw new Error('Set SIDEKICK_PROVIDER_URL to the Responses provider base URL, without credentials, query or fragment.');
  }
  if (!models().length) throw new Error('Set SIDEKICK_MODELS to at least one allowed model ID.');
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '127.0.0.1';
  const expected = digest(`Bearer ${SIDEKICK_MCP_TOKEN}`);
  const shutdown = new AbortController();
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && req.url === '/healthz') return res.writeHead(200).end('ok');
    if (req.url !== '/mcp') return res.writeHead(404).end();
    if (req.headers.origin !== undefined) return res.writeHead(403).end();
    if (!timingSafeEqual(expected, digest(req.headers.authorization ?? ''))) {
      return res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
    }
    if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
    if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return res.writeHead(415).end();

    const disconnected = new AbortController();
    res.once('close', () => disconnected.abort());
    const signal = AbortSignal.any([shutdown.signal, disconnected.signal]);
    let mcp;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > bodyLimit) return res.writeHead(413, { Connection: 'close' }).end();
        chunks.push(chunk);
      }
      let message;
      try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch {
        return res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }));
      }
      if (signal.aborted) return;
      const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
      mcp = createMcp({ signal, provider: provider.href.replace(/\/+$/, '') });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, message ?? false);
    } catch {
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy();
    } finally {
      if (mcp) await mcp.close();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      shutdown.abort();
      server.close();
      server.closeAllConnections();
    });
  }
  console.error(`Codex Sidekick HTTP listening on port ${server.address().port}`);
}
