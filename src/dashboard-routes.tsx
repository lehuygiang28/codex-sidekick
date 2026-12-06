import { Hono } from 'hono';
import { jsxRenderer } from 'hono/jsx-renderer';
import type { Config } from './config.js';
import { Dashboard } from './dashboard.js';
import { dashboardScript } from './dashboard-client.js';
import { initIdeConfig } from './dashboard-config.js';
import { styles } from './dashboard-style.js';

export function dashboardRoutes({ mode, enabled }: Config) {
  return new Hono()
    .get('/', jsxRenderer(), (c) => {
      c.header(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      );
      return c.render(<Dashboard mode={mode} enabled={enabled} />);
    })
    .get('/dashboard.css', (c) =>
      c.body(styles, 200, { 'Content-Type': 'text/css; charset=utf-8' }),
    )
    .get('/dashboard.js', (c) =>
      c.body(`${dashboardScript}\n;(${initIdeConfig.toString()})();`, 200, {
        'Content-Type': 'text/javascript; charset=utf-8',
      }),
    );
}
