export interface CursorModel {
  id: string;
  label: string;
}

export const referenceModels: CursorModel[] = [
  ['Composer 2.5', 'composer-2.5'],
  ['Grok 4.7', 'grok-4.7'],
  ['Grok 4.6', 'grok-4.6'],
  ['Grok 4.5', 'grok-4.5'],
  ['GPT-6.2 Sol', 'gpt-6.2-sol'],
  ['GPT-6.2 Astra', 'gpt-6.2-astra'],
  ['GPT-6.1 Sol', 'gpt-6.1-sol'],
  ['GPT-5.6 Sol', 'gpt-5.6-sol'],
  ['GPT-5.6 Terra', 'gpt-5.6-terra'],
  ['GPT-5.6 Luna', 'gpt-5.6-luna'],
  ['Claude Fable 5.2', 'claude-fable-5-2'],
  ['Claude Opus 5.5', 'claude-opus-5-5'],
  ['Claude Opus 5', 'claude-opus-5'],
  ['Claude Opus 4.8', 'claude-opus-4-8'],
  ['Claude Sonnet 5.5', 'claude-sonnet-5-5'],
  ['Claude Haiku 5.5', 'claude-haiku-5-5'],
  ['Gemini 4 Argon', 'gemini-4-argon'],
  ['Gemini 4 Carbon', 'gemini-4-carbon'],
  ['Gemini 4 Neon', 'gemini-4-neon'],
  ['Gemini 3.8 Flash', 'gemini-3.8-flash'],
  ['Gemini 3.1 Pro', 'gemini-3.1-pro'],
  ['Muse Wonder', 'muse-wonder'],
].map(([label, id]) => ({ label, id }));

export function parseLocalModels(value: string): CursorModel[] {
  const names = value.split(/[,\r\n]+/).map((name) => name.trim()).filter(Boolean);
  if (!names.length || names.some((name) => name.length > 120 || /[\x00-\x1F\x7F]/.test(name))) {
    throw new Error('Enter model names or IDs separated by commas (up to 120 characters each).');
  }
  const unique = new Map<string, CursorModel>();
  for (const label of names) {
    const key = label.toLowerCase();
    if (!unique.has(key)) unique.set(key, { id: label, label });
  }
  return [...unique.values()];
}

export function routeAlias(id: string) {
  return `router-${id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model'}`;
}

export function modelIdentity(model: CursorModel) {
  const id = model.id.trim().toLowerCase();
  // Gateway-qualified IDs are distinct, even when their final segments match.
  return id.includes('/') ? id : id.replace(/[\s._-]+/g, '');
}

export function matchingTargets(source: CursorModel | undefined, catalog: string[]) {
  if (!source) return [];
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const sourceId = normalize(source.id);
  const sourceName = normalize(source.label);
  const exact = catalog.filter((target) => target === source.id || target === source.label);
  if (source.id.includes('/') || source.label.includes('/')) return exact;
  return [...exact, ...catalog.filter((target) => {
    if (exact.includes(target)) return false;
    const model = normalize(target.slice(target.lastIndexOf('/') + 1));
    return model === sourceId || model === sourceName;
  })];
}
