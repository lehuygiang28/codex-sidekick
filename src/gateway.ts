export const OPENROUTER_CURSOR = 'https://openrouter.ai/api/v1/cursor';
export const OPENROUTER_CODEX = 'https://openrouter.ai/api/v1';
export const VERCEL_CURSOR = 'https://ai-gateway.vercel.sh/cursor/v1';
export const NINE_ROUTER = 'http://127.0.0.1:20128/v1';

export type Protocol = 'responses' | 'cursor' | 'chat';

interface GatewayConnection {
  endpoint: string;
  apiKey?: string;
}

export function baseUrl(value: string, remoteOnly = false) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a full base URL, including https://.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || (remoteOnly && loopback)) {
    throw new Error(remoteOnly ? 'Cursor BYOK needs a reachable HTTPS endpoint.' : 'Use HTTPS, or HTTP on loopback.');
  }
  if (url.username || url.password || url.search || url.hash || /[?#]/.test(value)) {
    throw new Error('Use a base URL without credentials, query parameters, or fragments.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (/\/(responses|chat\/completions|models)$/i.test(url.pathname)) {
    throw new Error('Enter the base URL without /responses, /chat/completions, or /models.');
  }
  return url.href.replace(/\/$/, '');
}

export function codexConfig({ endpoint, model, envKey }: { endpoint: string; model: string; envKey?: string }) {
  const quote = (value: string) => JSON.stringify(value).replaceAll('\u007f', '\\u007F');
  return `model = ${quote(model)}
model_provider = "cursor_codex_gateway"

[model_providers.cursor_codex_gateway]
name = "Cursor Codex Gateway"
base_url = ${quote(endpoint)}
wire_api = "responses"
supports_websockets = false
${envKey ? `env_key = ${quote(envKey)}\n` : ''}`;
}

export async function listModels({ endpoint, apiKey }: GatewayConnection): Promise<string[]> {
  const response = await fetch(`${endpoint}/models`, {
    redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Model catalog returned HTTP ${response.status}.`);
  }
  const payload: { data?: unknown } | null = await response.json();
  const data = payload?.data;
  if (!Array.isArray(data)) throw new Error('Expected an OpenAI-compatible model catalog.');
  const ids = data.map((entry: { id?: unknown } | null) => entry?.id)
    .filter((id): id is string => typeof id === 'string' && !!id.trim() && !/[\x00-\x1F\x7F]/.test(id));
  return [...new Set(ids)].sort();
}

export async function testGateway({ endpoint, model, protocol, apiKey }: GatewayConnection & { model: string; protocol: Protocol }) {
  await streamGateway({ endpoint, model, protocol, apiKey, prompt: 'Reply with the single word OK.' });
}

export async function streamGateway({ endpoint, model, protocol, apiKey, prompt, signal }: GatewayConnection & {
  model: string; protocol: Protocol; prompt: string; signal?: AbortSignal;
}) {
  const responses = protocol === 'responses';
  const body = {
    model,
    stream: true,
    ...(protocol === 'chat'
      ? { messages: [{ role: 'user', content: prompt }] }
      : { input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }] }),
    ...(responses ? { store: false } : {}),
  };
  const response = await fetch(`${endpoint}/${responses ? 'responses' : 'chat/completions'}`, {
    method: 'POST',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(50_000)]) : AbortSignal.timeout(30_000),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body || !/^text\/event-stream\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new Error(response.ok ? 'Expected a text/event-stream response.' : `Gateway returned HTTP ${response.status}.`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > 1_000_000) throw new Error('Gateway stream exceeded the size limit.');
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = /(?:\r\n|\n)\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart()).join('\n');
        if (!data) continue;
        if (!responses && data === '[DONE]' && text) return { text };
        if (data === '[DONE]') break;
        let event: { error?: unknown; type?: string; delta?: unknown; response?: { model?: unknown }; choices?: { delta?: { content?: unknown } }[] } | null;
        try {
          event = JSON.parse(data);
        } catch {
          throw new Error('Gateway sent invalid JSON in an SSE event.');
        }
        if (event?.error || ['error', 'response.failed', 'response.incomplete'].includes(event?.type ?? '')) {
          throw new Error('Gateway reported an error or incomplete response in the stream.');
        }
        if (responses && event?.type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta;
        if (responses && event?.type === 'response.completed' && text) {
          const reportedModel = event.response?.model;
          return { text, reportedModel: typeof reportedModel === 'string' ? reportedModel : undefined };
        }
        if (!responses) {
          for (const choice of event?.choices ?? []) {
            if (typeof choice.delta?.content === 'string') text += choice.delta.content;
          }
        }
      }
    }
    throw new Error('The stream ended without both text and the expected completion event.');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
