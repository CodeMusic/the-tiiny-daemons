// Getting a model onto the Tiiny, and finding room to load it. The Tiiny does the downloading and its own list says how far it is, so
// the app can be closed and opened again in the middle: there is nothing to resume, and never a second download to ask for.
import { GatewayError, type Gateway, type Model, type Npu } from '../net/gateway';
import { CutOff } from '../net/sse';
import { listOf } from '../tiiny/list';
import { fractionOf, stateIn, stateOf } from '../tiiny/models';

/** How much has come, 0 to 1, and about how long is left; null when that isn't known. */
export type Progress = { fraction: number | null, secondsLeft: number | null };
export type End = 'done' | 'failed' | 'cancelled';

type Listed = Pick<Gateway, 'models'>;
type Listener = { onProgress: (p: Progress) => void, end: (how: End) => void, fail: (e: unknown) => void };

const SMOOTH_S = 30;
const RATE_MIN_S = 10; // less than this says nothing about how long is left
const BEGIN_MS = 20_000; // how long one just asked for may take to be listed

/** What is going on at one gateway. `cancelled` is those cancelled from this phone. */
type Desk = { watches: Map<string, Watch>, starting: Map<string, Promise<void>>, cancelled: Set<string> };
const desks = new WeakMap<Listed, Desk>();

function deskOf(gateway: Listed): Desk {
  let desk = desks.get(gateway);
  if (!desk) desks.set(gateway, desk = { watches: new Map(), starting: new Map(), cancelled: new Set() });
  return desk;
}

/**
 * Tells how a download is going until it ends: one that is already under way, or that startDownload has just begun. However many
 * watch, the Tiiny is asked once. `signal` stops looking (a CutOff), which does nothing to the download.
 */
export function watchDownload(
  gateway: Listed, id: string, onProgress: (p: Progress) => void, { signal }: { signal?: AbortSignal } = {},
): Promise<End> {
  return new Promise((ok, fail) => {
    if (signal?.aborted) return fail(new CutOff('stopped'));
    const desk = deskOf(gateway);
    let watch = desk.watches.get(id);
    if (!watch) {
      watch = new Watch(gateway, id, desk);
      desk.watches.set(id, watch);
    }
    const over = () => signal?.removeEventListener('abort', stop);
    const me: Listener = { onProgress, end: (how) => { over(); ok(how); }, fail: (e) => { over(); fail(e); } };
    const stop = () => {
      watch.leave(me);
      me.fail(new CutOff('stopped'));
    };
    signal?.addEventListener('abort', stop);
    watch.join(me);
  });
}

/** Asks the Tiiny to download this, unless it has it, or is downloading it. */
export function startDownload(gateway: Listed & Pick<Gateway, 'download'>, id: string): Promise<void> {
  const desk = deskOf(gateway);
  const going = desk.starting.get(id);
  if (going) return going;
  const start = async () => {
    const list = listOf(gateway);
    const there = async () => !['absent', 'failed'].includes(stateIn(await list.fresh(), id));
    if (await there()) return;
    desk.cancelled.delete(id);
    try {
      await gateway.download(id);
    } catch (e) {
      if (!await there().catch(() => false)) throw e; // it may have begun all the same
    }
  };
  const started = start().finally(() => desk.starting.delete(id));
  desk.starting.set(id, started);
  return started;
}

/** Cancels a download. False if there was none to cancel: the same request would then delete the model. */
export async function cancelDownload(gateway: Listed & Pick<Gateway, 'remove'>, id: string): Promise<boolean> {
  const desk = deskOf(gateway);
  const list = listOf(gateway);
  if (stateIn(await list.fresh(), id) !== 'coming') return false;
  desk.cancelled.add(id);
  try {
    await gateway.remove(id);
  } catch (e) {
    desk.cancelled.delete(id);
    throw e;
  }
  await list.fresh().catch(() => {});
  return true;
}

/**
 * Whether a model fits beside what is loaded, and everything that is loaded: which of it to unload is for the person to say. `models`,
 * the Tiiny's list, gives each one's name and share. One that can't be told to fit doesn't.
 */
export function roomFor(npu: Npu, model: Pick<Model, 'id' | 'npu_usage'>, models: Model[] = []): { fits: boolean, loaded: Model[] } {
  const loaded = models.filter((m) => stateOf(m) === 'loaded');
  for (const { model_name: id } of (npu.occupants ?? []).flatMap((o) => o.activate_model ?? [])) {
    if (id && !loaded.some((m) => m.id === id)) loaded.push({ ...models.find((m) => m.id === id), id, status: 'running' });
  }
  if (loaded.some((m) => m.id === model.id)) return { fits: true, loaded };
  if (model.npu_usage === undefined) return { fits: !loaded.length, loaded };
  const { mem_used_mb: used = 0, mem_total_mb: total = 0 } = npu.devices?.[0] ?? {};
  const shares = loaded.reduce((sum, m) => sum + (m.npu_usage ?? 0), 0);
  const taken = Math.max(total > 0 ? (used / total) * 100 : 0, shares);
  return { fits: taken + model.npu_usage <= 100, loaded };
}

/** One download, for all who watch it. */
class Watch {
  readonly #list;
  readonly #listeners = new Set<Listener>();
  readonly #smooth = new Smooth();
  readonly #since = Date.now();
  #off: (() => void) | null = null;
  #last: Progress | null = null;
  #begun = false;
  #missed = 0;

  constructor(gateway: Listed, readonly id: string, readonly desk: Desk) {
    this.#list = listOf(gateway);
  }

  join(me: Listener): void {
    this.#listeners.add(me);
    if (this.#last) me.onProgress(this.#last);
    this.#off ??= this.#list.look(() => this.#heard(), true);
  }

  leave(me: Listener): void {
    this.#listeners.delete(me);
    if (!this.#listeners.size) this.#close();
  }

  #close(): Listener[] {
    this.#off?.();
    if (this.desk.watches.get(this.id) === this) this.desk.watches.delete(this.id);
    const all = [...this.#listeners];
    this.#listeners.clear();
    return all;
  }

  #heard(): void {
    const { models, wrong } = this.#list.now();
    if (wrong instanceof GatewayError) {
      if (wrong.status === 401) for (const l of this.#close()) l.fail(wrong); // this phone was cut off
      else if (this.#last) this.#tell({ ...this.#last, secondsLeft: null });
      return;
    }
    const row = models?.find((m) => m.id === this.id);
    const state = row ? stateOf(row) : 'absent';
    if (row && state === 'coming') {
      this.#begun = true;
      this.#missed = 0;
      this.#tell(this.#smooth.add(fractionOf(row), Date.now()));
    } else if (state === 'failed' && this.#begun) {
      this.#end('failed');
    } else if (state === 'absent' || state === 'failed') {
      this.#missed++;
      if (this.desk.cancelled.has(this.id)) this.#end('cancelled');
      else if (this.#missed > 1 && (this.#begun || Date.now() - this.#since > BEGIN_MS)) this.#end('failed');
    } else {
      this.#end('done');
    }
  }

  #tell(p: Progress): void {
    this.#last = p;
    for (const l of [...this.#listeners]) l.onProgress(p);
  }

  #end(how: End): void {
    this.desk.cancelled.delete(this.id);
    for (const l of this.#close()) l.end(how);
  }
}

/** The Tiiny's numbers, made fit to watch: never back, never past what it says, and each change spread over 30 s. */
class Smooth {
  #most: number | null = null; // the most it has said
  #shown = 0;
  #at = 0;
  #said: { at: number, most: number }[] = []; // in the last 30 s

  add(fraction: number | null, at: number): Progress {
    if (fraction === null) return { fraction: this.#most === null ? null : this.#shown, secondsLeft: null };
    if (this.#most === null) {
      this.#most = this.#shown = fraction;
    } else {
      this.#most = Math.max(this.#most, fraction);
      const s = Math.max(0, at - this.#at) / 1000;
      this.#shown += (this.#most - this.#shown) * (1 - Math.exp(-s * 3 / SMOOTH_S)); // 95% of the way in 30 s
    }
    this.#at = at;
    this.#said = [...this.#said.filter((p) => p.at <= at && at - p.at <= SMOOTH_S * 1000), { at, most: this.#most }];
    const first = this.#said[0];
    const s = (at - first.at) / 1000;
    const rate = s >= RATE_MIN_S ? (this.#most - first.most) / s : 0;
    return { fraction: this.#shown, secondsLeft: rate > 0 ? (1 - this.#most) / rate : null };
  }
}
