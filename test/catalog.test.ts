import { expect, test, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';

test('catalog checks the configured gateway after authentication and preserves the allowlist', async () => {
  const token = 'fixture-mcp-token-12345678901234567890';
  const settings = config(
    {
      SIDEKICK_HTTP_ENABLED: 'true',
      SIDEKICK_MCP_TOKEN: token,
      SIDEKICK_PROVIDER_URL: 'https://gateway.example/v1',
      SIDEKICK_PROVIDER_API_KEY: 'fixture-key',
      SIDEKICK_MODELS: 'cx/default,cx/other',
    },
    false,
  );
  const upstream = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', upstream);
  const delegate = vi.fn();
  const app = createApp(settings, delegate);
  const endpoint = '/api/models/catalog';
  const auth = { Authorization: `Bearer ${token}` };
  expect((await app.request(endpoint)).status).toBe(401);
  expect((await app.request('/healthz')).status).toBe(200);
  expect(upstream).not.toHaveBeenCalled();

  upstream.mockResolvedValueOnce(
    Response.json({ data: [{ id: 'cx/other' }, { id: 'unexpected' }] }),
  );
  const result = await app.request(endpoint, { headers: auth });
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    models: [
      { id: 'cx/default', listed: false },
      { id: 'cx/other', listed: true },
    ],
  });
  expect(upstream).toHaveBeenCalledWith(
    'https://gateway.example/v1/models',
    expect.objectContaining({
      headers: { Authorization: 'Bearer fixture-key', Accept: 'application/json' },
      redirect: 'error',
      signal: expect.any(AbortSignal),
    }),
  );

  for (const response of [
    new Response('private diagnostic', { status: 500 }),
    new Response(null),
    new Response('x'.repeat(1024 * 1024 + 1)),
    Response.json({ data: [{ id: 1 }] }),
  ]) {
    upstream.mockResolvedValueOnce(response);
    const failed = await app.request(endpoint, { headers: auth });
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: 'Gateway catalog unavailable.' });
  }
  expect(settings.models).toEqual(['cx/default', 'cx/other']);
  expect(delegate).not.toHaveBeenCalled();
});
