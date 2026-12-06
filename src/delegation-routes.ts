import { Hono, type MiddlewareHandler } from 'hono';
import { validator } from 'hono/validator';
import { checkCatalog } from './catalog.js';
import { presets, taskSchema, type Config, type Delegate } from './config.js';

const modelNames = new Map<string, string>(presets);
const validateTask = validator('json', (value, c) => {
  const task = taskSchema.safeParse(value);
  if (!task.success)
    return c.json(
      { error: 'Enter a task of 1–48,000 characters and choose an enabled model.' },
      400,
    );
  return task.data;
});

export function delegationRoutes(
  settings: Config,
  delegate: Delegate,
  requestSignal: (signal: AbortSignal) => AbortSignal,
  limitBody: MiddlewareHandler,
) {
  return new Hono()
    .get('/models', (c) =>
      c.json({ models: settings.models.map((id) => ({ id, name: modelNames.get(id) ?? id })) }),
    )
    .get('/models/catalog', async (c) => {
      const models = await checkCatalog(settings, requestSignal(c.req.raw.signal));
      if (!models) return c.json({ error: 'Gateway catalog unavailable.' }, 502);
      return c.json({ models });
    })
    .post('/delegate', limitBody, validateTask, async (c) => {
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
}
