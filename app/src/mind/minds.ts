// Each daemon's mind, kept on this phone, and what talk does to it. A change is made to the mind as it is kept at that moment, and kept,
// in one step: so a score that was long in coming undoes nothing that was done meanwhile.
// T-831: the mind is ONE MIND's core (./core.ts); this file only keeps it, and carries a mind kept by an older build over.
import type { AskMind } from '../minds/ask';
import type { Sql } from '../store/chats';
import { AXES, LIT_CONFIG, TRAITS, TYPE_SIDE, litFold, litPush, memoryNormalize, mindNew, mindPush, mindRead, mindSetSpecies, mindSetValues, mindSettle, type Change, type LitEvent, type LitWho, type Memory } from './core';
import { daemonOf } from '../daemons/catalog';
import { topicsOf } from './topics';
import { score } from './score';
import type { Mind, MindConfig, Nature, State, TiinyConfig, Trait } from './types';

/** A daemon: its number in the game, and its nature as the game has it. */
export type Who = { id: number, base: { p: Nature } };

/**
 * What is kept of one (v2, T-831). `own` is its nature as set by hand, over the game's. `set` is its personality now as
 * set by hand, kept as the species value that gives it, so it stays when the game's nature changes and goes when it is
 * put back to its nature. `game` is the game's nature the mind was last brought to, to tell when it has changed.
 */
type Kept = { v: 2, mind: Mind, own: Partial<Nature>, set: Partial<Nature>, game: Nature, memory?: Memory };

/**
 * T-831: who a daemon is to its memory (MEMORY-LIT FEELINGS): its number as its seed, its two types' sides from the
 * catalog (none known: both weighed alike), and this phone's offset from UTC for the hour it came at.
 */
export function litWho({ id }: Who, now: number): LitWho {
  const types = daemonOf(id)?.types ?? [];
  const sides = types.map((t) => TYPE_SIDE[t]).filter((x): x is 'REASON' | 'INSTINCT' => !!x);
  return { seed: id, sides, offsetMin: -new Date(now).getTimezoneOffset() };
}

/** The night a memory is folded at: the last 4 a.m. here. */
export function lastFold(now: number): number {
  const d = new Date(now);
  d.setHours(4, 0, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const clamp = (x: number, lo = -10, hi = 10): number => Math.max(lo, Math.min(hi, x));
const obj = (x: unknown): Record<string, any> => (x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, any> : {});
const natureIn = (x: unknown): x is Nature => TRAITS.every((t) => num(obj(x)[t]));
const same = (a: Nature, b: Nature): boolean => TRAITS.every((t) => a[t] === b[t]);
const wanted = ({ own, set }: Kept, game: Nature): Nature => ({ ...game, ...own, ...set });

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
  load(who: Who, cfg: MindConfig): Mind {
    const now = this.#now();
    try {
      const kept = this.#read(who, now, cfg);
      if (!kept) return mindNew({ ...who.base.p }, now);
      const current = brought(kept, who, now, cfg);
      try {
        this.#write(who.id, current);
      } catch {
        // it will be worked out again from what was kept
      }
      return current.mind;
    } catch {
      return mindNew({ ...who.base.p }, now);
    }
  }

  /** Its nature as the game has it, with what was set by hand of that: what it goes back to. Never throws. */
  nature(who: Who): Nature {
    try {
      const [row] = this.#sql.all<{ mind: string }>('SELECT mind FROM minds WHERE daemon = ?', who.id);
      const r = row ? obj(JSON.parse(row.mind)) : {};
      return { ...who.base.p, ...(r.v === 2 ? traits(r.own) : traits(obj(r.own).p)) };
    } catch {
      return { ...who.base.p };
    }
  }

  /** What it is and feels now, as the core reads it. Never throws. */
  read(who: Who, cfg: MindConfig): State {
    return mindRead(this.load(who, cfg), this.#now(), cfg);
  }

  /** Changes it, and keeps it. Throws if this phone can't. */
  change(who: Who, cfg: MindConfig, work: (mind: Mind, now: number) => Mind): void {
    this.#change(who, cfg, (kept, now) => ({ ...kept, mind: work(kept.mind, now) }));
  }

  /**
   * T-831: an event felt through its memory (MEMORY-LIT FEELINGS): the memory folded at the first event after the night,
   * then IN ORDER, AT ONCE and the corpus callosum make the one push the core takes; what was felt is remembered. The memory
   * stays on this phone, beside the mind: it is never sent. Throws if this phone can't keep it.
   */
  feel(who: Who, cfg: MindConfig, make: (mind: Mind, now: number) => LitEvent | null): void {
    this.#change(who, cfg, (kept, now) => {
      const e = make(kept.mind, now);
      if (!e) return kept;
      const lit = litWho(who, now);
      let memory = memoryNormalize(kept.memory);
      if (memory.folded < lastFold(now)) memory = litFold(memory, now, LIT_CONFIG, lit.offsetMin);
      const r = litPush(kept.mind, memory, e, now, lit, cfg);
      return { ...kept, mind: r.mind, memory: r.memory };
    });
  }

  /** What it is or feels now, set by hand. */
  set(who: Who, cfg: MindConfig, change: Change): void {
    this.#change(who, cfg, (kept, now) => {
      const mind = mindSetValues(kept.mind, change, now, cfg);
      const set = { ...kept.set };
      for (const t of TRAITS) if (num(change.p?.[t])) set[t] = mind.species[t];
      return { ...kept, mind, set };
    });
  }

  /** Its nature, set by hand: a trait of it. Its mood at rest follows, as the core works it out. */
  setNature(who: Who, cfg: MindConfig, p: Partial<Nature>): void {
    this.#change(who, cfg, (kept, now) => {
      const own = { ...kept.own };
      const set = { ...kept.set };
      for (const t of TRAITS) if (num(p[t])) { own[t] = clamp(Math.round(p[t])); delete set[t]; }
      const next = { ...kept, own, set };
      return { ...next, mind: mindSetSpecies(kept.mind, wanted(next, kept.game), now, cfg) };
    });
  }

  /** Back to its nature, with what was set by hand of that. */
  calm(who: Who, cfg: MindConfig): void {
    this.#change(who, cfg, (kept, now) => ({ ...kept, set: {}, mind: mindNew({ ...kept.game, ...kept.own }, now) }));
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

  #change(who: Who, cfg: MindConfig, work: (kept: Kept, now: number) => Kept): void {
    const now = this.#now();
    const kept = this.#read(who, now, cfg);
    const fresh: Kept = { v: 2, mind: mindNew({ ...who.base.p }, now), own: {}, set: {}, game: { ...who.base.p } };
    this.#write(who.id, work(kept ? brought(kept, who, now, cfg) : fresh, now));
    this.wake();
  }

  #read(who: Who, now: number, cfg: MindConfig): Kept | null {
    const [row] = this.#sql.all<{ mind: string }>('SELECT mind FROM minds WHERE daemon = ?', who.id);
    return row ? readKept(row.mind, who, now, cfg) : null;
  }

  #write(id: number, kept: Kept): void {
    this.#sql.run('INSERT OR REPLACE INTO minds (daemon, mind) VALUES (?, ?)', id, JSON.stringify(kept));
  }
}

/** Brought up to now: onto the game's nature if that has changed since, with what was set by hand over it; then settled. */
function brought(kept: Kept, { base }: Who, now: number, cfg: MindConfig): Kept {
  const changed = !same(kept.game, base.p);
  const game = { ...base.p };
  const mind = changed ? mindSetSpecies(kept.mind, wanted(kept, game), now, cfg) : kept.mind;
  return { ...kept, game, mind: mindSettle(mind, now, cfg) };
}

/** Null if there is no mind in it. A v1 record (the Tiiny's own rules, before T-831) is carried over. Anything else wrong, the core puts right. */
function readKept(text: string, who: Who, now: number, cfg: MindConfig): Kept | null {
  try {
    const r = obj(JSON.parse(text));
    const mind = obj(r.mind);
    if (r.v === 2) {
      if (!natureIn(mind.species)) return null;
      return { v: 2, mind: mind as Mind, own: traits(r.own), set: traits(r.set), game: natureIn(r.game) ? { ...r.game } : { ...who.base.p },
               ...(r.memory ? { memory: memoryNormalize(r.memory) } : {}) };   // T-831: kept before memory came, it has none
    }
    const base = obj(mind.base);
    if (!natureIn(base.p) || !AXES.every((a) => num(obj(base.m)[a]))) return null;
    return fromV1(mind, traits(obj(r.own).p), who, now, cfg);
  } catch {
    return null;
  }
}

/**
 * A mind the Tiiny kept with its own rules: `{ base: { p, m }, p, m, thought, extreme, drifted, seen }`. Its nature
 * then becomes its species, and how far its personality had come from that becomes drift, within the fence. Its moods,
 * thought, extremes and the days its traits drifted are kept. Moods set by hand at rest are gone: the core works its
 * mood at rest out from its nature.
 */
function fromV1(old: Record<string, any>, own: Partial<Nature>, who: Who, now: number, cfg: MindConfig): Kept {
  const species = { ...old.base.p } as Nature;
  const p = obj(old.p);
  const drift = Object.fromEntries(TRAITS.map((t) => [t, num(p[t]) ? clamp(Math.round(p[t] - species[t]), -cfg.driftMost, cfg.driftMost) : 0])) as Nature;
  const mind = { v: 1, species, drift, bond: 0, m: old.m, thought: old.thought, extreme: old.extreme, drifted: old.drifted, together: now, causes: [], seen: old.seen } as unknown as Mind;
  return { v: 2, mind, own, set: {}, game: { ...who.base.p } };
}

/** Those of them that are values. */
function traits(x: unknown): Partial<Nature> {
  const out: Partial<Nature> = {};
  for (const t of TRAITS) if (num(obj(x)[t])) out[t as Trait] = clamp(Math.round(obj(x)[t]));
  return out;
}

type Talk = { minds: Minds, daemon: Who, said: string, answered: string, cfg: () => TiinyConfig };

/**
 * After a reply: has the exchange scored, and moves the mind of the daemon that gave it, as the core's `chat` event: time
 * together, its shifts multiplied by `strength` before the core holds each to its most. `ask` may go only where the
 * message might. Never throws.
 */
export async function talkMoves(ask: AskMind, { minds, daemon, said, answered, cfg }: Talk): Promise<void> {
  try {
    const asked = cfg();
    // Any answered exchange is time together, whatever it is scored as: RESTLESS is for being left alone (T-831)
    try {
      minds.change(daemon, asked, (now, at) => mindPush(now, { kind: 'chat', at, together: true }, at, asked));
    } catch {
      // a phone that cannot keep it still has the exchange scored
    }
    if (!(asked.strength > 0)) return; // talk doesn't move it
    const mind = minds.load(daemon, asked);
    const { thought } = mind;
    const found = await score(ask, mind, said, answered, { cfg: asked });
    if (!found) return;
    const c = cfg();
    const shifts = Object.fromEntries(Object.entries(found.shifts).map(([a, v]) => [a, (v as number) * c.strength]));
    const tags = topicsOf(said);   // T-831: what it was about, for memory: its own words, by pattern
    minds.feel(daemon, c, (now, at) => {
      const same = !!thought && now.thought?.axis === thought.axis && now.thought.why === thought.why; // and not another, come meanwhile
      return { kind: 'chat', at, shifts, why: found.why, resolved: found.resolved && same, together: true, tags };
    });
  } catch {
    // its mood is as it was
  }
}
