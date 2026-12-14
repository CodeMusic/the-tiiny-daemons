// T-831 (the dreams plan, Task 9; the user, 2026-12-13: "Its own nights, kept on it"): a daemon talked with yesterday sleeps on the
// Tiiny, and on the first open after 6 a.m. it has dreamt, with the same ask as the companion's (the vendored dreams.ts, never a new
// one). The dream, and the signature that will one day go home with CALL HOME, stay on this phone; the waking push goes into the
// Tiiny's own mind. Every word a model is asked is dreams.ts's, and DRAFT there.
import {
  checkNight, dreamImage, dreamTwice, dreamWords, dreamtRow, dreamtShifts, quality, writtenTone,
  type Dream, type Dreamer, type Night, type Write,
} from '../../vendor/companion/src/damagotchi/dreams';
import { signatureOf, type Signature } from '../../vendor/companion/src/psyche/dreamprint';
import { askOnce, type AskMind } from '../minds/ask';
import type { Sql } from '../store/chats';
import type { Daemon } from '../daemons/catalog';
import { mindPush } from '../mind/core';
import type { Minds } from '../mind/minds';
import type { MindConfig, State } from '../mind/types';
import { feeling, toDaemon } from '../mind/words';

export type { Dream, Night, Signature };

const HOUR = 3_600_000;
/** The hour a daemon wakes on the Tiiny, here. */
export const WAKE_HOUR = 6;
/** No night begins earlier than this before waking (8 p.m.), and none is longer. */
const LONGEST = 10;

/** The last 6 a.m. here: the morning a night ends at. */
export function lastWake(now: number): number {
  const d = new Date(now);
  d.setHours(WAKE_HOUR, 0, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/**
 * The night of a daemon last talked with at `lastTalk`, that wakes when the app is first opened (`now`) after `wake`: from the
 * last talk, but no earlier than 8 p.m., to the opening, but no more than ten hours. The Tiiny can't see a daemon stir or be tucked
 * in, so neither is ever said. Null when there was no night to speak of (under an hour).
 */
export function nightFor(lastTalk: number, wake: number, now: number): Night | null {
  const from = Math.max(lastTalk, wake - LONGEST * HOUR);
  const to = Math.min(now, from + LONGEST * HOUR);
  const n = checkNight({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), stirs: 0, tucked: false });
  return typeof n === 'string' ? null : n;
}

/** What it is asked of the day before: only how much was said, never what (that stays in the conversation). DRAFT. */
export function dayWords(talks: number): string {
  return talks <= 1 ? 'a few words together' : talks < 6 ? 'some talk together' : 'a long talk together';
}

/** A dream as the Tiiny keeps it: the companion's own shape, and its signature. */
export type Kept = { dream: Dream, signature: Signature };

/** Who it was talked with in the day before a morning, how often, and when last. */
export type Due = { daemon: number, talks: number, last: number };

export class Dreams {
  readonly #sql: Sql;
  readonly #going = new Set<string>(); // nights being dreamt now, so a second opening doesn't dream one twice

  constructor(sql: Sql) {
    this.#sql = sql;
    sql.exec('CREATE TABLE IF NOT EXISTS dreams (daemon INTEGER NOT NULL, wake INTEGER NOT NULL, dream TEXT NOT NULL, PRIMARY KEY (daemon, wake))');
  }

  /** Each daemon the person said anything to in DAEMONS mode in the day before `wake`, that has not dreamt that night. */
  due(wake: number): Due[] {
    const talked = this.#sql.all<{ daemon: string, talks: number, last: number }>(
      `SELECT t.daemon AS daemon, COUNT(*) AS talks, MAX(m.at) AS last FROM threads t JOIN messages m ON m.thread = t.id
       WHERE t.mode = 'daemons' AND m.role = 'user' AND m.at >= ? AND m.at < ? GROUP BY t.daemon`,
      wake - 24 * HOUR, wake,
    );
    const done = new Set(this.#sql.all<{ daemon: number }>('SELECT daemon FROM dreams WHERE wake = ?', wake).map((r) => r.daemon));
    return talked.map((r) => ({ daemon: Number(r.daemon), talks: r.talks, last: r.last }))
      .filter((r) => Number.isInteger(r.daemon) && !done.has(r.daemon) && !this.#going.has(`${r.daemon}@${wake}`));
  }

  /** Its newest, or null. */
  last(daemon: number): Kept | null {
    const [row] = this.#sql.all<{ dream: string }>('SELECT dream FROM dreams WHERE daemon = ? ORDER BY wake DESC LIMIT 1', daemon);
    try {
      return row ? JSON.parse(row.dream) as Kept : null;
    } catch {
      return null;
    }
  }

  /** Every dream kept, newest first: what CALL HOME will one day carry. */
  all(daemon: number): Kept[] {
    return this.#sql.all<{ dream: string }>('SELECT dream FROM dreams WHERE daemon = ? ORDER BY wake DESC', daemon)
      .flatMap(({ dream }) => { try { return [JSON.parse(dream) as Kept]; } catch { return []; } });
  }

  /** Forgets them, as a daemon's conversation and mind are forgotten. */
  forget(daemon: number): void {
    this.#sql.run('DELETE FROM dreams WHERE daemon = ?', daemon);
  }

  /** While it is being dreamt, no other opening takes it; true if this one may. */
  take(daemon: number, wake: number): boolean {
    const key = `${daemon}@${wake}`;
    if (this.#going.has(key)) return false;
    this.#going.add(key);
    return true;
  }

  let(daemon: number, wake: number): void {
    this.#going.delete(`${daemon}@${wake}`);
  }

  keep(daemon: number, wake: number, kept: Kept): void {
    this.#sql.run('INSERT OR REPLACE INTO dreams (daemon, wake, dream) VALUES (?, ?, ?)', daemon, wake, JSON.stringify(kept));
  }
}

/** Who is dreaming, as dreams.ts tells it to the model: its INDEX self, the words it says of itself, its feelings and its State. */
export function dreamerOf(daemon: Daemon, state: State, person: string): Dreamer {
  return {
    nickname: daemon.name, name: daemon.name, types: daemon.types.join('/'), category: daemon.category, entry: daemon.entry, said: daemon.said,
    trainer: person.trim() || undefined, feelings: toDaemon(feeling(state).words), state,
  };
}

/** A Write for dreams.ts from one way of asking: one answer at a time, nobody waiting on it. */
export function writeWith(ask: AskMind, model: { model: string, thinking?: boolean }, ms = 300_000): Write {
  return async (system, user, most) => {
    const heard = await askOnce(ask, {
      system, shortSystem: system, messages: [{ role: 'user', content: user }], task: 'quick', maxTokens: most + 320, ...model,
    }, { ms, most: 6000 });
    return heard?.text ?? null;
  };
}

type Night1 = { daemon: Daemon, due: Due, wake: number, now: number, minds: Minds, dreams: Dreams, cfg: MindConfig, person: string, write: Write | null };

/**
 * One daemon's night: told twice and made whole by the model if one answers (dreamTwice), else the written dream (dreamWords); kept
 * with its signature, and the waking push (`dreamt`, its shifts from dreamtShifts; a VIVID night eases the thought a round) put
 * into its mind. Null when there was no night. Never throws.
 */
export async function dreamNight({ daemon, due, wake, now, minds, dreams, cfg, person, write }: Night1): Promise<Kept | null> {
  if (!dreams.take(daemon.id, wake)) return null;
  try {
    const n = nightFor(due.last, wake, now);
    if (!n) return null;
    const st = minds.read(daemon, cfg);
    const told = write ? await dreamTwice(n, dayWords(due.talks), dreamerOf(daemon, st, person), write).catch(() => null) : null;
    const q = quality(n);
    const image = dreamImage({ to: n.to, personality: daemon.id, quality: q }, st);
    const dream: Dream = {
      ...n, id: Math.floor(wake / 60_000), at: new Date(now).toISOString(), quality: q, by: told ? 'module' : 'words',
      text: told?.text ?? dreamWords(n, daemon.name, daemon.id, st), nickname: daemon.name, species: daemon.id, personality: daemon.id,
      device: 'tiiny', image, tone: told?.tone ?? writtenTone(q, st),
      ...(told ? { title: told.title, left: told.left, right: told.right, ...(told.centre !== undefined ? { centre: told.centre } : {}) } : {}),
    };
    const kept: Kept = { dream, signature: signatureOf(dream) };
    dreams.keep(daemon.id, wake, kept);
    const row = dreamtRow(dream, st);
    try {
      minds.change(daemon, cfg, (m, at) => mindPush(m, {
        kind: 'dreamt', at, shifts: dreamtShifts(row.quality, row.tone, row.near), ...(row.quality === 'vivid' ? { eases: 1 } : {}),
      }, at, cfg));
    } catch {
      // the dream is kept; its mood is as it was
    }
    return kept;
  } catch {
    return null;
  } finally {
    dreams.let(daemon.id, wake);
  }
}
