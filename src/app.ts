import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { secureHeaders } from 'hono/secure-headers';
import type { Config, Delegate } from './config.js';
import { dashboardRoutes } from './dashboard-routes.js';
import { delegationRoutes } from './delegation-routes.js';
import { mcpRoutes } from './mcp-routes.js';

export function createApp(
  settings: Config,
  delegate: Delegate,
  shutdown = new AbortController().signal,
  mcpDelegate = delegate,
) {
  const authenticate = bearerAuth({ token: settings.token });
  const protectedRoute = (allowDashboard: boolean) =>
    createMiddleware(async (c, next) => {
      if (!settings.enabled) return c.text('Remote delegation is disabled.', 503);
      const origin = c.req.header('Origin');
      if (origin) {
        const source = URL.parse(origin);
        const target = new URL(c.req.url);
        // Coolify terminates TLS before forwarding the request to Node.
        const sameHost =
          source?.host === target.host &&
          (source.protocol === 'https:' || source.protocol === target.protocol);
        if (!allowDashboard || !sameHost) return c.text('Origin is not allowed.', 403);
      }
      return authenticate(c, next);
    });
  const requestSignal = (signal: AbortSignal) => AbortSignal.any([shutdown, signal]);
  const limitBody = bodyLimit({ maxSize: 320 * 1024 });

  return new Hono()
    .use(secureHeaders({ referrerPolicy: 'no-referrer' }), async (c, next) => {
      c.header('Cache-Control', 'no-store');
      await next();
    })
    .get('/healthz', (c) => c.text('ok'))
    .use('/api/*', protectedRoute(true))
    .use('/mcp', protectedRoute(false))
    .route('/', dashboardRoutes(settings))
    .route('/api', delegationRoutes(settings, delegate, requestSignal, limitBody))
    .route('/mcp', mcpRoutes(settings, mcpDelegate, requestSignal, limitBody));
}
