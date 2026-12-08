// Reading the Tiiny's rows: what state a model is in, what it is for, how large. docs/tiiny-api.md says what a real one was seen to
// say (running, downloaded, not_downloaded). What it says in between was not recorded, so that is guessed at, and nothing relies on it.
import { thinkers } from '../chat/turns';
import type { Model, StoreModel } from '../net/gateway';
import type { Settings } from '../store/settings';
import type { Progress } from '../voice/download';

/** absent: not on the Tiiny. coming: downloading. here: downloaded, not loaded. leaving: being unloaded. failed: its download did. */
export type State = 'absent' | 'coming' | 'here' | 'loading' | 'loaded' | 'leaving' | 'failed';

type Row = { status?: string, progress?: number };

export function stateOf({ status, progress }: Row): State {
  const said = (status ?? '').toLowerCase();
  const part = fractionOf({ progress });
  if (said === 'running' || said === 'loaded') return 'loaded';
  if (said === 'downloaded') return 'here';
  if (said === 'not_downloaded') return part && part < 1 ? 'coming' : 'absent';
  if (/fail|error/.test(said)) return 'failed';
  if (/cancel/.test(said)) return 'absent';
  if (/download|pull|queue|paus|verif|install/.test(said)) return 'coming';
  if (/unload|stop/.test(said)) return 'leaving';
  if (/load|start/.test(said)) return 'loading';
  if (part !== null && part < 1) return 'coming';
  return said === 'pending' ? 'loading' : 'here';
}

export const stateIn = (models: Model[], id: string): State => {
  const row = models.find((m) => m.id === id);
  return row ? stateOf(row) : 'absent';
};

/** How much of it has come, 0 to 1; null when the Tiiny doesn't say. */
export function fractionOf({ progress }: Row): number | null {
  return typeof progress === 'number' && Number.isFinite(progress) ? Math.min(Math.max(progress / 100, 0), 1) : null;
}

/** In bytes; null when the Tiiny doesn't say. */
export function sizeOf({ size, tags }: { size?: number, tags?: StoreModel['tags'] }): number | null {
  return size || tags?.find((t) => t.size)?.size || null;
}

// DRAFT words from here on.
export function sizeWords(bytes: number | null): string {
  if (!bytes) return 'size not known';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

export function timeWords(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.round(seconds / 3600);
  if (seconds < 60) return 'less than a minute left';
  if (minutes < 60) return minutes === 1 ? 'about a minute left' : `about ${minutes} minutes left`;
  return hours === 1 ? 'about an hour left' : `about ${hours} hours left`;
}

export function comingWords(p: Progress | undefined): string {
  if (typeof p?.fraction !== 'number') return 'Downloading…';
  return `Downloading, ${Math.floor(p.fraction * 100)}%${p.secondsLeft === null ? '' : `, ${timeWords(p.secondsLeft)}`}`;
}

export const aboutModel = (kind: string, size: number | null, share: number | undefined): string =>
  [kind, sizeWords(size), share === undefined ? null : `${share}% of the NPU`].filter(Boolean).join(' · ');

export const KINDS = ['Chat', 'Voice', 'Hearing', 'Music', 'Pictures', 'Video', 'Other'] as const;
export type Kind = (typeof KINDS)[number];

const SIGNS: [RegExp, Kind][] = [
  [/text[- ]to[- ]text|text[- ]generation/i, 'Chat'], [/to[- ]speech/i, 'Voice'], [/asr|speech/i, 'Hearing'], [/music/i, 'Music'],
  [/to[- ](image|3d)/i, 'Pictures'], [/to[- ]video/i, 'Video'],
];

export const kindOf = (type: string | undefined): Kind => SIGNS.find(([sign]) => sign.test(type ?? ''))?.[1] ?? 'Other';

/** What the store's screen needs of a row: the rest of it is long. */
export type Offer = { id: string, name: string, kind: Kind, size: number | null, npu_usage?: number, params?: string };

export const slim = (rows: StoreModel[]): Offer[] => rows.map((r) => ({
  id: r.model_id, name: r.name || r.model_id.split('/').at(-1)!, kind: kindOf(r.type), size: sizeOf(r), npu_usage: r.npu_usage, params: r.params,
}));

export function inStore(offers: Offer[], words: string, kind: Kind | 'All'): Offer[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  return offers.filter((o) => {
    const text = `${o.id} ${o.name}`.toLowerCase();
    return (kind === 'All' || o.kind === kind) && wanted.every((w) => text.includes(w));
  });
}

export type Job = keyof Settings['models'];

const FOR: Record<Job, Kind> = { large: 'Chat', quick: 'Chat', voice: 'Voice', music: 'Music' };

/** The models on the Tiiny, loaded or not, that can do this job. */
export const choices = (job: Job, models: Model[]): Model[] =>
  models.filter((m) => kindOf(m.type) === FOR[job] && ['here', 'loading', 'loaded', 'leaving'].includes(stateOf(m)));

/** The one to use when none was chosen. Chat's is the one chooseModel takes; none is ever one that would have to be loaded to chat. */
export function suggested(job: Job, models: Model[]): Model | undefined {
  if (job === 'quick') return thinkers(models)[0];
  if (job === 'large') return thinkers(models).sort((a, b) => (b.npu_usage ?? 0) - (a.npu_usage ?? 0))[0];
  const able = choices(job, models);
  return able.find((m) => job === 'voice' && /voice-?design/i.test(m.id)) ?? able.find((m) => stateOf(m) === 'loaded') ?? able[0];
}
