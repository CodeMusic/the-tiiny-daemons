// Each daemon's mind, kept on this phone, and what talk does to it. A change is made to the mind as it is kept at that moment, and kept,
// in one step: so a score that was long in coming undoes nothing that was done meanwhile.
import type { AskMind } from '../minds/ask';
import type { Sql } from '../store/chats';
import { AXES, TRAITS, clamp, isTime } from './curve';
import { newMind, push, rebase, setBase, setValues, type Change } from './mood';
import { score } from './score';
import type { Base, Mind, MindConfig, Trait } from './types';

/** A daemon: its number in the game, and its nature as the game has it. */
export type Who = { id: number, base: Base };

/**
 * What is kept of one. Its nature is the game's, which may be written anew, with `own` over it: the values of it set by hand. `set` is
 * the traits set by hand as they are now. The `base` in `mind` is only what it was last worked out with, to tell when the game's has changed.
 */
type Kept = { mind: Mind, own: { p: Partial<Base['p']>, m: Partial<Base['m']> }, set: Trait[] };

export class Minds {
  readonly #sql: Sql;
  readonly #now: () => number;
  readonly #told = new Set<() => void>();
  #rounds = 0;

  constructor(sql: Sql, now: () => number = Date.now) {
    this.#sql = sql;
    this.#now = now;
    sql.exec('CREATE TABLE IF NOT EXISTS minds (daemon INTEGER PRIMARY KEY, mind TEXT NOT NULL)');
  }

  /** As it is now: at its nature, if nothing has moved it or what was kept can't be read. Never throws. */
  load({ id, base }: Who, cfg: MindConfig): Mind {
    const now = this.#now();
    try {
      const kept = this.#read(id);
      if (!kept) return newMind(base, now);
      const current = brought(kept, base, now, cfg);
      try {
        this.#write(id, current);
      } catch {
        // it will be worked out again from what was kept
      }
      return current.mind;
    } catch {
      return newMind(base, now);
    }
  }

  /** Changes it, and keeps it. Throws if this phone can't. */
  change(who: Who, cfg: MindConfig, work: (mind: Mind, now: number) => Mind): void {
    this.#change(who, cfg, (kept, now) => ({ ...kept, mind: work(kept.mind, now) }));
  }

  /** What it is or feels now, set by hand. */
  set(who: Who, cfg: MindConfig, change: Change): void {
    this.#change(who, cfg, ({ mind, own, set }, now) => ({ mind: setValues(mind, change, now, cfg), own, set: TRAITS.filter((t) => set.includes(t) || change.p?.[t] !== undefined) }));
  }

  /** Its nature, set by hand. */
  setNature(who: Who, cfg: MindConfig, change: Change): void {
    this.#change(who, cfg, ({ mind, own, set }, now) => ({ mind: setBase(mind, change, now, cfg), own: numbers({ p: { ...own.p, ...change.p }, m: { ...own.m, ...change.m } }), set }));
  }

  /** Back to its nature, with what was set by hand of that. */
  calm(who: Who, cfg: MindConfig): void {
    this.#change(who, cfg, ({ mind, own }, now) => ({ mind: newMind(mind.base, now), own, set: [] }));
  }

  /** Every daemon back to its nature. */
  calmAll(find: (id: number) => Who | null, cfg: MindConfig): void {
    for (const { daemon } of this.#sql.all<{ daemon: number }>('SELECT daemon FROM minds')) {
      const who = find(daemon);
      if (who) this.calm(who, cfg);
    }
  }

  /** As the game has it: nothing set by hand, and nothing felt. */
  forget({ id }: Who): void {
    this.#sql.run('DELETE FROM minds WHERE daemon = ?', id);
    this.wake();
  }

  /** Whoever shows one is to look again. */
  wake(): void {
    this.#rounds++;
    for (const tell of [...this.#told]) tell();
  }

  /** Changes whenever any mind does. */
  rounds = (): number => this.#rounds;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  #change({ id, base }: Who, cfg: MindConfig, work: (kept: Kept, now: number) => Kept): void {
    const now = this.#now();
    const kept = this.#read(id);
    this.#write(id, work(kept ? brought(kept, base, now, cfg) : { mind: newMind(base, now), own: { p: {}, m: {} }, set: [] }, now));
    this.wake();
  }

  #read(id: number): Kept | null {
    const [row] = this.#sql.all<{ mind: string }>('SELECT mind FROM minds WHERE daemon = ?', id);
    return row ? readKept(row.mind) : null;
  }

  #write(id: number, kept: Kept): void {
    this.#sql.run('INSERT OR REPLACE INTO minds (daemon, mind) VALUES (?, ?)', id, JSON.stringify(kept));
  }
}

/** Brought up to now, on its nature as it now is. */
const brought = ({ mind, own, set }: Kept, base: Base, now: number, cfg: MindConfig): Kept =>
  ({ mind: rebase(mind, { p: { ...base.p, ...own.p }, m: { ...base.m, ...own.m } }, set, now, cfg), own, set });

/** Null if there is no mind in it. Anything else that is wrong with the mind, `settle` puts right. */
function readKept(text: string): Kept | null {
  try {
    const { mind, own, set } = JSON.parse(text) as Kept;
    const { p, m } = mind.base;
    if (!TRAITS.every((t) => isTime(p[t])) || !AXES.every((a) => isTime(m[a]))) return null;
    return { mind, own: numbers(own), set: TRAITS.filter((t) => Array.isArray(set) && set.includes(t)) };
  } catch {
    return null;
  }
}

/** Those of them that are values. */
function numbers(change: Change | undefined): Kept['own'] {
  const own: Kept['own'] = { p: {}, m: {} };
  for (const t of TRAITS) if (isTime(change?.p?.[t])) own.p[t] = clamp(change.p[t]);
  for (const a of AXES) if (isTime(change?.m?.[a])) own.m[a] = clamp(change.m[a]);
  return own;
}

type Talk = { minds: Minds, daemon: Who, said: string, answered: string, cfg: () => MindConfig };

/** After a reply: has the exchange scored, and moves the mind of the daemon that gave it. `ask` may go only where the message might. Never throws. */
export async function talkMoves(ask: AskMind, { minds, daemon, said, answered, cfg }: Talk): Promise<void> {
  try {
    const asked = cfg();
    if (!(asked.strength > 0)) return; // talk doesn't move it
    const mind = minds.load(daemon, asked);
    const { thought } = mind;
    const found = await score(ask, mind, said, answered, { cfg: asked });
    if (!found) return;
    minds.change(daemon, cfg(), (now, at) => {
      const same = !!thought && now.thought?.axis === thought.axis && now.thought.why === thought.why; // and not another, come meanwhile
      return push(now, found.shifts, found.why, found.resolved && same, at, cfg());
    });
  } catch {
    // its mood is as it was
  }
}
