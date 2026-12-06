import { config, type Env } from './config.js';
import { createApp } from './app.js';
import { responsesDelegate } from './responses.js';

export default {
  fetch(request: Request, env: Env) {
    try {
      const settings = config(env, true);
      return createApp(settings, responsesDelegate(settings)).fetch(request);
    } catch {
      return new Response('Invalid Sidekick deployment configuration.', { status: 503 });
    }
  },
};
