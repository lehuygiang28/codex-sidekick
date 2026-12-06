import { selectModel, type Config, type Delegate } from './config.js';

let active = 0;
export function responsesDelegate(settings: Config): Delegate {
  return async (task, signal) => {
    const model = selectModel(task, settings.models);
    if (active >= 2) throw new Error('Delegation is busy. Retry shortly.');
    active++;
    try {
      const reply = await fetch(`${settings.provider}/responses`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
        headers: { Authorization: `Bearer ${settings.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          input: task.task,
          stream: false,
          store: false,
          max_output_tokens: 8192,
        }),
      });
      if (!reply.ok || !reply.body) {
        await reply.body?.cancel();
        throw new Error(
          'Responses provider rejected the request. Check model access and provider configuration.',
        );
      }
      const reader = reply.body.getReader();
      const decoder = new TextDecoder();
      let raw = '';
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 1024 * 1024) throw new Error('Provider response exceeded the size limit.');
          raw += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel();
      }
      const data = JSON.parse(raw + decoder.decode()) as {
        status?: string;
        output?: { type?: string; content?: { type?: string; text?: string }[] }[];
      };
      if (data.status && data.status !== 'completed')
        throw new Error('The model response did not complete.');
      const text = data.output
        ?.filter((item) => item.type === 'message')
        .flatMap((item) => item.content ?? [])
        .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
        .trim();
      if (!text) throw new Error('The provider returned no final answer.');
      return { requestedModel: model ?? null, text };
    } finally {
      active--;
    }
  };
}
