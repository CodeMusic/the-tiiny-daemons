// Getting the Tiiny ready to speak, or to make songs (song/ready.ts): its voice downloaded, then loaded, each only once a person on an
// owner's phone has said so. Nothing is ever unloaded here.
import type { Gateway, Model, Npu } from '../net/gateway';
import { within } from '../net/sse';
import type { Keep, Settings } from '../store/settings';
import { loadModel, unsure, whyNot } from '../tiiny/actions';
import { listOf } from '../tiiny/list';
import { sizeOf, stateIn, type State } from '../tiiny/models';
import { roomFor, startDownload, watchDownload, type Progress } from './download';
import { voiceIn } from './state';

/** What there is to show of it. here: downloaded, and not loaded. room: it may not fit. try: it can speak, and never has. */
export type Notice =
  | { is: 'coming', progress: Progress | null }
  | { is: 'here' | 'loading' | 'try' }
  | { is: 'room', id: string }
  | { is: 'wrong', why: string };

/** How a person is asked. */
export type Asker = { download(size: number | null): Promise<boolean>, load(): Promise<boolean>, owner(): void };

type Home = Pick<Gateway, 'models' | 'store' | 'download' | 'load' | 'npu'>;
type Using = Pick<Settings, 'models' | 'kind'>;

const LOAD_MS = 180_000;
const LIST_MS = 8_000; // longer, and speaking is simply tried: that soon finds whether anybody is there
const MORE_MS = 4_000; // for what is only good to know

/** What is being got ready: `find` is which model that is, and `chosen` the one to try if the Tiiny can't be asked, if a person chose one. */
export type What = { name: string, find(models: Model[], using: Using): { id: string, state: State }, chosen(using: Using): string, stopped: string, slow: string };

// DRAFT words.
const VOICE_STEPS: What = {
  name: 'voice',
  find: voiceIn,
  chosen: (using) => using.models.voice,
  stopped: 'The voice stopped downloading before it had finished.',
  slow: "Your Tiiny hasn't said that the voice is loaded yet. Try again in a while.",
};

export class Steps {
  readonly #home: Home;
  readonly #keep: Keep;
  readonly #what: What;
  readonly #told = new Set<() => void>();
  #now: Notice | null = null;
  #asking = false; // a person is being asked
  #listing: Promise<Model[]> | null = null;
  #working = false; // downloading, loading, or watching either

  constructor(home: Home, keep: Keep, what = VOICE_STEPS) {
    this.#home = home;
    this.#keep = keep;
    this.#what = what;
  }

  now = (): Notice | null => this.#now;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  /**
   * Speaking is wanted: the model to ask for it, or null, the next step having been offered. One that can't be told of is tried. Once the
   * signal comes it is no longer wanted, and nobody is asked anything; but a yes to what was asked already still counts.
   */
  async press(using: Using, ask: Asker, signal?: AbortSignal): Promise<string | null> {
    const models = await within(() => this.#list(), LIST_MS, signal).catch(() => null);
    if (signal?.aborted) return null;
    const { id, state } = this.#what.find(models ?? [], using);
    if (!models) return this.#what.chosen(using) || id;
    if (state === 'loaded') {
      this.#tried();
      if (!this.#working) this.#show(null);
      return id;
    }
    if (state === 'coming') void this.#watch(id);
    else if (state === 'loading') void this.#load(id, false);
    else if (using.kind !== 'owner') ask.owner();
    else if (state === 'absent' || state === 'failed') {
      const size = await this.#size(id, signal);
      if (await this.#yes(() => ask.download(size), signal)) void this.#download(id);
    } else if (!await this.#fits(id, models, signal)) {
      if (!signal?.aborted) this.#show({ is: 'room', id });
    } else if (await this.#yes(() => ask.load(), signal)) void this.#load(id);
    return null;
  }

  async #yes(ask: () => Promise<boolean>, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted || this.#asking) return false;
    this.#asking = true;
    try {
      return await ask();
    } finally {
      this.#asking = false;
    }
  }

  /** The Tiiny's models: asked for once, for however many presses. */
  #list(): Promise<Model[]> {
    return this.#listing ??= listOf(this.#home).fresh().finally(() => { this.#listing = null; });
  }

  /** The person has said to load it, if it fits. */
  async load(using: Using): Promise<void> {
    if (this.#working || using.kind !== 'owner') return;
    try {
      const models = await listOf(this.#home).fresh();
      const { id } = this.#what.find(models, using);
      if (await this.#fits(id, models)) await this.#load(id);
      else this.#show({ is: 'room', id });
    } catch (e) {
      this.#show({ is: 'wrong', why: whyNot(e) });
    }
  }

  /** The person has said to load it, whether or not it fits. */
  loadAnyway(id: string): void {
    void this.#load(id);
  }

  /** The Tiiny's models have been seen. */
  look(models: Model[], using: Using): void {
    if (this.#working) return;
    const { id, state } = this.#what.find(models, using);
    if (state === 'coming' && using.kind === 'owner') void this.#watch(id);
    else if (state === 'loaded') {
      if (this.#now?.is !== 'try') this.#ready();
    } else if (this.#now?.is === 'try' || (this.#now?.is === 'here' && state !== 'here')) this.#show(null);
  }

  /** "Try it" has been seen. It never will be again. */
  shown(): void {
    this.#tried();
  }

  dismiss(): void {
    if (!this.#working) this.#show(null);
  }

  get #key(): string {
    return `${this.#what.name}-tried`;
  }

  #tried(): void {
    try {
      if (!this.#keep.get(this.#key)) this.#keep.set(this.#key, 'yes');
    } catch {
      // then it is said again another time
    }
  }

  #ready(): void {
    this.#show(this.#keep.get(this.#key) ? null : { is: 'try' });
  }

  async #size(id: string, signal?: AbortSignal): Promise<number | null> {
    const row = (await within(() => this.#home.store(), MORE_MS, signal).catch(() => [])).find((m) => m.model_id === id);
    return row ? sizeOf(row) : null;
  }

  async #fits(id: string, models: Model[], signal?: AbortSignal): Promise<boolean> {
    const full = await within(() => this.#home.npu(), MORE_MS, signal).catch((): Npu => ({}));
    return roomFor(full, models.find((m) => m.id === id) ?? { id }, models).fits;
  }

  #download(id: string): Promise<void> {
    return this.#work({ is: 'coming', progress: null }, async () => {
      await startDownload(this.#home, id);
      return this.#come(id);
    });
  }

  #watch(id: string): Promise<void> {
    return this.#work({ is: 'coming', progress: null }, () => this.#come(id));
  }

  async #come(id: string): Promise<Notice | null> {
    const how = await watchDownload(this.#home, id, (progress) => this.#show({ is: 'coming', progress }));
    if (how === 'done') return { is: 'here' };
    return how === 'failed' ? { is: 'wrong', why: this.#what.stopped } : null;
  }

  #load(id: string, start = true): Promise<void> {
    return this.#work({ is: 'loading' }, async () => {
      try {
        if (start) await loadModel(this.#home, id);
        else if (!await this.#appears(id)) return { is: 'wrong', why: this.#what.slow };
      } catch (e) {
        if (!unsure(e)) throw e;
        if (!await this.#appears(id)) return { is: 'wrong', why: this.#what.slow }; // it may be starting all the same
      }
      return 'ready';
    });
  }

  /** Whether it is loaded, before too long. */
  #appears(id: string): Promise<boolean> {
    const list = listOf(this.#home);
    return new Promise((tell) => {
      const over = (is: boolean) => {
        clearTimeout(timer);
        off();
        tell(is);
      };
      const timer = setTimeout(() => over(false), LOAD_MS);
      const off = list.look(() => {
        const { models, wrong } = list.now();
        const state = wrong || !models ? null : stateIn(models, id);
        if (state === 'loaded') over(true);
        else if (state === 'failed' || state === 'absent') over(false);
      }, true);
    });
  }

  /** One thing at a time, shown as it goes; then what came of it. */
  async #work(first: Notice, work: () => Promise<Notice | 'ready' | null>): Promise<void> {
    if (this.#working) return;
    this.#working = true;
    this.#show(first);
    const last = await work().catch((e): Notice => ({ is: 'wrong', why: whyNot(e) }));
    this.#working = false;
    if (last === 'ready') this.#ready();
    else this.#show(last);
  }

  #show(notice: Notice | null): void {
    if (notice === this.#now) return;
    this.#now = notice;
    for (const tell of [...this.#told]) tell();
  }
}

const all = new WeakMap<Home, Map<What, Steps>>();

/** A gateway's one lot, for its voice or whatever else. */
export function stepsOf(home: Home, keep: Keep, what = VOICE_STEPS): Steps {
  let mine = all.get(home);
  if (!mine) all.set(home, mine = new Map());
  let steps = mine.get(what);
  if (!steps) mine.set(what, steps = new Steps(home, keep, what));
  return steps;
}
