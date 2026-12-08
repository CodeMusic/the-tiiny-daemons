// The Tiiny's own list of models, asked for over and over while anybody looks at it and the app is open: once for however many
// look, and never two at a time.
import { GatewayError, type Model } from '../net/gateway';
import { stateOf } from './models';

/** `models` is null until it has been had; `at` is when that last was. With `wrong`, that was before something went wrong. */
export type Seen = { models: Model[] | null, at: number, wrong: GatewayError | null };

type Asked = { models(): Promise<Model[]> };

const SOON_MS = 3_000; // something is on its way
const LATER_MS = 12_000;

let awake = true;
const looked = new Set<ModelList>(); // those that somebody looks at

/** Whether the app is in front of anybody. Nothing is asked while it isn't. */
export function setAwake(on: boolean): void {
  if (on === awake) return;
  awake = on;
  for (const list of looked) list.wake();
}

export class ModelList {
  readonly #from: Asked;
  readonly #lookers = new Map<object, { tell: () => void, soon: boolean }>();
  #seen: Seen = { models: null, at: 0, wrong: null };
  #asking: Promise<void> | null = null;
  #next: ReturnType<typeof setTimeout> | undefined;

  constructor(from: Asked) {
    this.#from = from;
  }

  now = (): Seen => this.#seen;

  /** Tells of every answer, until what this gives back is called. `soon`: something is expected to change. */
  look = (tell: () => void, soon = false): (() => void) => {
    const me = {};
    this.#lookers.set(me, { tell, soon });
    looked.add(this);
    this.wake();
    return () => {
      this.#lookers.delete(me);
      if (this.#lookers.size) return;
      looked.delete(this);
      clearTimeout(this.#next);
    };
  };

  /** The list as it is now, or why it can't be had. */
  fresh = async (): Promise<Model[]> => {
    await this.#asking; // begun before now
    await this.#ask();
    if (this.#seen.wrong) throw this.#seen.wrong;
    return this.#seen.models!;
  };

  wake(): void {
    clearTimeout(this.#next);
    if (awake && this.#lookers.size) void this.#ask();
  }

  #ask(): Promise<void> {
    return this.#asking ??= this.#once().finally(() => {
      this.#asking = null;
      clearTimeout(this.#next);
      if (awake && this.#lookers.size) this.#next = setTimeout(() => this.#ask(), this.#soon() ? SOON_MS : LATER_MS);
    });
  }

  async #once(): Promise<void> {
    try {
      this.#seen = { models: await this.#from.models(), at: Date.now(), wrong: null };
    } catch (e) {
      this.#seen = { ...this.#seen, wrong: e instanceof GatewayError ? e : new GatewayError(0, 'the gateway could not be reached') };
    }
    for (const { tell } of [...this.#lookers.values()]) tell();
  }

  #soon(): boolean {
    if (this.#seen.wrong) return false;
    return [...this.#lookers.values()].some((l) => l.soon)
      || !!this.#seen.models?.some((m) => ['coming', 'loading', 'leaving'].includes(stateOf(m)));
  }
}

const lists = new WeakMap<Asked, ModelList>();

/** A gateway's one list. */
export function listOf(gateway: Asked): ModelList {
  let list = lists.get(gateway);
  if (!list) lists.set(gateway, list = new ModelList(gateway));
  return list;
}
