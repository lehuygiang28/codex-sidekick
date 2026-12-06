import { z } from 'zod';
import type { Config } from './config.js';

const schema = z.object({ data: z.array(z.object({ id: z.string() })) });
const maxCatalogBytes = 1024 * 1024;

export async function checkCatalog({ provider, key, models }: Config, signal: AbortSignal) {
  try {
    const response = await fetch(`${provider}/models`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return null;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let raw = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxCatalogBytes) return null;
        raw += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel();
    }

    const catalog = schema.parse(JSON.parse(raw + decoder.decode()));
    const listed = new Set(catalog.data.map(({ id }) => id));
    return models.map((id) => ({ id, listed: listed.has(id) }));
  } catch {
    return null;
  }
}
