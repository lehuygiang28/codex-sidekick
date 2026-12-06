import { mcpTaskSchema, type Config, type Delegate } from './config.js';
import { DelegationError } from './delegation-error.js';
import { createRoot, models, removeRoot, run } from './worker.js';

const idleMs = 12 * 60 * 60 * 1000;
const maxSessions = 100;

type Session = {
  root: string;
  model: string | undefined;
  expiry: NodeJS.Timeout | undefined;
};

export function sessionDelegate(
  shutdown: AbortSignal,
  provider?: Pick<Config, 'provider' | 'key'>,
  allowed = models(),
): Delegate {
  const sessions = new Map<string, Session>();
  const discard = async (id: string, session: Session) => {
    clearTimeout(session.expiry);
    sessions.delete(id);
    await removeRoot(session.root);
  };
  const retain = (id: string, session: Session) => {
    session.expiry = setTimeout(
      () => void Promise.allSettled([discard(id, session)]),
      idleMs,
    ).unref();
    sessions.delete(id);
    sessions.set(id, session);
  };
  shutdown.addEventListener(
    'abort',
    () => {
      void Promise.allSettled(
        [...sessions]
          .filter(([, session]) => session.expiry)
          .map(([id, session]) => discard(id, session)),
      );
    },
    { once: true },
  );

  return async (input, requestSignal) => {
    const task = mcpTaskSchema.parse(input);
    const signal = AbortSignal.any([shutdown, requestSignal]);
    const previous = task.sessionId ? sessions.get(task.sessionId) : undefined;
    if (task.sessionId && !previous)
      throw new DelegationError(
        'SESSION_NOT_FOUND',
        'Session was not found or has expired. Omit sessionId to start over and include relevant context.',
      );
    if (previous && !previous.expiry)
      throw new DelegationError(
        'SESSION_BUSY',
        'A turn is already running for this session.',
        true,
      );
    if (previous && task.model !== undefined && task.model !== previous.model)
      throw new DelegationError(
        'SESSION_MODEL_MISMATCH',
        'Omit model to keep the session model, or omit sessionId to start a session with a different model.',
      );
    if (previous) {
      clearTimeout(previous.expiry);
      previous.expiry = undefined;
    }
    let root = previous?.root;
    try {
      const result = await run(
        task,
        signal,
        provider,
        allowed,
        async () => {
          root ??= await createRoot();
          return root;
        },
        true,
        previous,
      );
      if (signal.aborted) throw new DelegationError('CANCELLED', 'Delegation cancelled.');
      if (sessions.size >= maxSessions && !previous) {
        for (const [id, session] of sessions) {
          if (!session.expiry) continue;
          void Promise.allSettled([discard(id, session)]);
          break;
        }
      }
      retain(result.sessionId!, {
        root: root!,
        model: result.requestedModel ?? undefined,
        expiry: undefined,
      });
      return result;
    } catch (error) {
      if (previous && shutdown.aborted) await discard(task.sessionId!, previous);
      else if (previous) retain(task.sessionId!, previous);
      else if (root) await removeRoot(root);
      throw error;
    }
  };
}
