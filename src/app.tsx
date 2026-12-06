import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { html } from 'hono/html';
import { secureHeaders } from 'hono/secure-headers';
import { validator } from 'hono/validator';
import { createMiddleware } from 'hono/factory';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { presets, taskSchema, type Config, type Delegate } from './config.js';
import { createMcp } from './mcp.js';
import { Dashboard } from './dashboard.js';
import { dashboardScript } from './dashboard-client.js';
import { styles } from './dashboard-style.js';

export function createApp(
  settings: Config,
  delegate: Delegate,
  shutdown = new AbortController().signal,
) {
  const app = new Hono();
  app.use('*', secureHeaders({ referrerPolicy: 'no-referrer' }), async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.get('/healthz', (c) => c.text('ok'));
  app.get('/', (c) => {
    c.header(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    return c.html(
      html`<!doctype html>${(<Dashboard mode={settings.mode} enabled={settings.enabled} />)}`,
    );
  });
  app.get('/dashboard.css', (c) =>
    c.body(styles, 200, { 'Content-Type': 'text/css; charset=utf-8' }),
  );
  app.get('/dashboard.js', (c) =>
    c.body(dashboardScript, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }),
  );

  const authenticate = bearerAuth({ token: settings.token });
  const protectedRoute = (allowDashboard: boolean) =>
    createMiddleware(async (c, next) => {
      if (!settings.enabled) return c.text('Remote delegation is disabled.', 503);
      const origin = c.req.header('Origin');
      if (origin) {
        const source = URL.parse(origin);
        const target = new URL(c.req.url);
        // Coolify terminates TLS before forwarding the request to Node.
        const sameSite =
          source?.host === target.host &&
          (source.protocol === 'https:' || source.protocol === target.protocol);
        if (!allowDashboard || !sameSite) {
          return c.text('Origin is not allowed.', 403);
        }
      }
      return authenticate(c, next);
    });
  const requestSignal = (signal: AbortSignal) => AbortSignal.any([shutdown, signal]);
  const jsonBody = bodyLimit({ maxSize: 320 * 1024 });
  const api = new Hono().use('*', protectedRoute(true));
  const names = new Map<string, string>(presets);
  api.get('/models', (c) =>
    c.json({ models: settings.models.map((id) => ({ id, name: names.get(id) ?? id })) }),
  );
  const validateTask = validator('json', (value, c) => {
    const task = taskSchema.safeParse(value);
    if (!task.success)
      return c.json(
        { error: 'Enter a task of 1–48,000 characters and choose an enabled model.' },
        400,
      );
    return task.data;
  });
  api.post('/delegate', jsonBody, validateTask, async (c) => {
    try {
      return c.json(await delegate(c.req.valid('json'), requestSignal(c.req.raw.signal)));
    } catch {
      return c.json(
        {
          error:
            'Delegation failed. Check model access, provider configuration, or retry after another task finishes.',
        },
        502,
      );
    }
  });
  app.route('/api', api);
  app.use('/mcp', protectedRoute(false));
  app.post('/mcp', jsonBody, async (c) => {
    if (c.req.header('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json')
      return c.text('Expected application/json.', 415);
    let parsedBody: unknown;
    try {
      parsedBody = await c.req.json();
    } catch {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } },
        400,
      );
    }
    const mcp = createMcp(
      settings.models,
      delegate,
      requestSignal(c.req.raw.signal),
      settings.mode,
    );
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    try {
      await mcp.connect(transport);
      return await transport.handleRequest(c.req.raw, { parsedBody: parsedBody ?? false });
    } finally {
      await mcp.close();
    }
  });
  app.all('/mcp', (c) => c.text('Method not allowed.', 405, { Allow: 'POST' }));
  return app;
}
