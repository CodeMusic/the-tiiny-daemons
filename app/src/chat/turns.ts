// What is sent with a message, and to which model.
import type { Turn } from '../minds/ask';
import type { Model } from '../net/gateway';
import type { Settings } from '../store/settings';

const TITLE_MAX = 40;

/** As many of the newest messages as fit, whole and in order; the newest always. */
export function fitTurns<T extends { text: string }>(messages: T[], maxChars = 24000): T[] {
  let from = messages.length - 1;
  let left = maxChars - (messages[from]?.text.length ?? 0);
  while (from > 0 && left >= messages[from - 1].text.length) left -= messages[--from].text.length;
  return messages.slice(Math.max(from, 0));
}

/** The conversation as a model wants it: person first, then turn about, which some models insist on. Never any thinking. */
export function toSend(messages: { role: Turn['role'], text: string }[]): Turn[] {
  const turns: Turn[] = [];
  for (const { role, text } of fitTurns(messages.filter((m) => m.text.trim()))) {
    const last = turns.at(-1);
    if (last?.role === role) last.content += '\n\n' + text;
    else if (last || role === 'user') turns.push({ role, content: text });
  }
  return turns;
}

/** The default instructions and the profile, or "" when there is nothing to say. DRAFT words. */
export function systemMessage({ instructions, profile }: Pick<Settings, 'instructions' | 'profile'>): string {
  return [instructions.trim(), personWords(profile)].filter(Boolean).join('\n\n');
}

/** Who is talking, or "". Never their picture. DRAFT words. */
export function personWords(profile: Pick<Settings['profile'], 'name' | 'about'>): string {
  const name = profile.name.trim();
  const about = profile.about.trim();
  return [name && `The person you are talking with is called ${name}.`, about && `About them, in their words: ${about}`].filter(Boolean).join('\n');
}

/** A conversation's title: its first words. */
export function titleOf(words: string): string {
  const letters = Array.from(words.trim().replace(/\s+/g, ' '));
  if (letters.length <= TITLE_MAX) return letters.join('');
  const space = letters.lastIndexOf(' ', TITLE_MAX);
  return letters.slice(0, space > TITLE_MAX / 2 ? space : TITLE_MAX).join('') + '…';
}

/** The loaded models that can chat: not the voices, the music or the pictures. */
export const thinkers = (models: Model[]): Model[] =>
  models.filter((m) => m.status === 'running' && (!m.type || /text[- ]to[- ]text|text[- ]generation/i.test(m.type)));

export type Chosen = { id: string, name: string, missing: boolean };

/** The conversation's own model, else the usual one, else the first loaded. One that isn't loaded is `missing`, never replaced. */
export function chooseModel(models: Model[] | null, own: string, usual: string): Chosen {
  const loaded = thinkers(models ?? []);
  const id = own || usual || loaded[0]?.id || '';
  return { id, name: nameOf(models, id), missing: models !== null && !loaded.some((m) => m.id === id) };
}

export const nameOf = (models: Model[] | null, id: string): string => models?.find((m) => m.id === id)?.display_name || id.split('/').at(-1)!;

/** Whether to offer the thinking switch: yes, unless the model says it can't think, or can't help it. */
export const canSwitchThinking = (model: Model | undefined): boolean => model?.thinking?.supported !== false && model?.thinking?.toggleable !== false;
