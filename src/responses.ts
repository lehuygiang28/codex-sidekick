import { z } from 'zod';
import { selectModel, type Config, type Delegate } from './config.js';
import { DelegationError } from './delegation-error.js';

const responseSchema = z.object({
  status: z.string().optional(),
  output: z
    .array(
      z.object({
        type: z.string().optional(),
        content: z
          .array(z.object({ type: z.string().optional(), text: z.unknown().optional() }))
          .optional(),
      }),
    )
    .optional(),
});

function providerRejection(status: number) {
  const prefix = `Responses provider rejected the request (HTTP ${status}).`;
  switch (status) {
    case 401:
    case 403:
      return new DelegationError(
        'PROVIDER_ACCESS_DENIED',
        `${prefix} Ask the Sidekick operator to check the gateway credentials and model permissions.`,
      );
    case 429:
      return new DelegationError(
        'PROVIDER_RATE_LIMITED',
        `${prefix} Back off before retrying; ask the operator to check quota if it persists.`,
        true,
      );
    default:
      return new DelegationError(
        'PROVIDER_REJECTED',
        `${prefix} Check the enabled model or ask the operator to check the gateway.`,
        status >= 500,
      );
  }
}

function parseResponse(raw: string) {
  try {
    return responseSchema.parse(JSON.parse(raw));
  } catch {
    throw new DelegationError(
      'INVALID_PROVIDER_RESPONSE',
      'The gateway did not return a valid Responses payload. Ask the operator to check the gateway.',
    );
  }
}

let active = 0;
export function responsesDelegate(settings: Config): Delegate {
  return async (task, signal) => {
    if (task.sessionId)
      throw new DelegationError(
        'SESSIONS_UNSUPPORTED',
        'This Responses server does not support Codex sessions. Omit sessionId and include the relevant context in task.',
      );
    const model = selectModel(task, settings.models);
    if (signal.aborted) throw new DelegationError('CANCELLED', 'Delegation cancelled.');
    if (active >= 2) throw new DelegationError('BUSY', 'Delegation is busy. Retry shortly.', true);
    const timeout = AbortSignal.timeout(90000);
    active++;
    try {
      const reply = await fetch(`${settings.provider}/responses`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([signal, timeout]),
        headers: { Authorization: `Bearer ${settings.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          input: task.task,
          stream: false,
          store: false,
          max_output_tokens: 8192,
        }),
      });
      if (!reply.ok) {
        await reply.body?.cancel();
        throw providerRejection(reply.status);
      }
      if (!reply.body)
        throw new DelegationError('NO_ANSWER', 'The provider returned no response body.');
      const reader = reply.body.getReader();
      const decoder = new TextDecoder();
      let raw = '';
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 1024 * 1024)
            throw new DelegationError(
              'OUTPUT_LIMIT',
              'Provider response exceeded the size limit. Ask for a shorter answer or split the task.',
            );
          raw += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel();
      }
      const data = parseResponse(raw + decoder.decode());
      if (data.status && data.status !== 'completed')
        throw new DelegationError(
          'INCOMPLETE_RESPONSE',
          'The model response did not complete. Try a smaller task or another enabled model.',
        );
      const text = data.output
        ?.filter((item) => item.type === 'message')
        .flatMap((item) => item.content ?? [])
        .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
        .trim();
      if (!text)
        throw new DelegationError(
          'NO_ANSWER',
          'The provider returned no final answer. Try a more focused task or another enabled model.',
        );
      return { requestedModel: model ?? null, text };
    } catch (error) {
      if (error instanceof DelegationError) throw error;
      if (signal.aborted) throw new DelegationError('CANCELLED', 'Delegation cancelled.');
      if (timeout.aborted)
        throw new DelegationError(
          'TIMEOUT',
          'The gateway timed out after 90 seconds. Try splitting the task or using a faster enabled model.',
        );
      throw new DelegationError(
        'PROVIDER_UNREACHABLE',
        'Could not complete the connection to the gateway. Retry with backoff; if it persists, ask the operator to check connectivity.',
        true,
      );
    } finally {
      active--;
    }
  };
}
