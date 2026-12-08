import type { Config, Delegate } from './config.js';
import { sessionDelegate } from './codex-sessions.js';
import { opencodeDelegate } from './opencode.js';

/** Node HTTP worker selected by SIDEKICK_CLI. Workers keep the direct Responses API. */
export function createNodeDelegate(settings: Config, shutdown: AbortSignal): Delegate {
  if (settings.cli === 'opencode') return opencodeDelegate(settings);
  return sessionDelegate(
    shutdown,
    { provider: settings.provider, key: settings.key },
    settings.models,
  );
}
