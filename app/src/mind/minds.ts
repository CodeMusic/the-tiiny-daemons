// Each daemon's mind, kept on this phone, and what talk does to it. A change is made to the mind as it is kept at that moment, and kept,
// in one step: so a score that was long in coming undoes nothing that was done meanwhile.
import type { AskMind } from '../minds/ask';
import type { Sql } from '../store/chats';
import { AXES, TRAITS, isTime } from './curve';
import { settle } from './drift';
import { newMind, push } from './mood';
import { score } from './score';
import type { Base, Mind, MindConfig } from './types';

/** A daemon: its number in the game, and its nature. */
export type Who = { id: number, base: Base };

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
      const mind = settle(kept, now, cfg);
      try {
        this.#write(id, mind);
      } catch {
        // it will be worked out again from what was kept
      }
      return mind;
    } catch {
      return newMind(base, now);
    }
  }

  /** Changes it, and keeps it. Throws if this phone can't. */
  change({ id, base }: Who, cfg: MindConfig, work: (mind: Mind, now: number) => Mind): void {
    const now = this.#now();
    const kept = this.#read(id);
    this.#write(id, work(kept ? settle(kept, now, cfg) : newMind(base, now), now));
    this.wake();
  }

  /** Back to its nature. */
  calm(who: Who, cfg: MindConfig): void {
    this.change(who, cfg, (mind, now) => newMind(mind.base, now));
  }

  /** Every daemon back to its nature. */
  calmAll(): void {
    for (const { daemon } of this.#sql.all<{ daemon: number }>('SELECT daemon FROM minds')) {
      const kept = this.#read(daemon);
      if (kept) this.#write(daemon, newMind(kept.base, this.#now()));
      else this.#sql.run('DELETE FROM minds WHERE daemon = ?', daemon);
    }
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

  #read(id: number): Mind | null {
    const [row] = this.#sql.all<{ mind: string }>('SELECT mind FROM minds WHERE daemon = ?', id);
    return row ? readMind(row.mind) : null;
  }

  #write(id: number, mind: Mind): void {
    this.#sql.run('INSERT OR REPLACE INTO minds (daemon, mind) VALUES (?, ?)', id, JSON.stringify(mind));
  }
}

/** Null if it is no mind: one with no nature of its own. Anything else that is wrong with it, `settle` puts right. */
function readMind(text: string): Mind | null {
  try {
    const mind = JSON.parse(text) as Mind;
    const { p, m } = mind.base;
    return TRAITS.every((t) => isTime(p[t])) && AXES.every((a) => isTime(m[a])) ? mind : null;
  } catch {
    return null;
  }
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
