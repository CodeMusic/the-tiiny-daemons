// What a daemon says in a bubble now and then: the companion's own rule (vendor bubbles.ts), fed from this phone. Its words are DRAFT.
import {
  bubbleInSlot, heardWith, markHeard, readHeard, showingAt, slotOf, SLOT_MIN, type Bubble, type BubbleInput, type Heard,
} from '../../vendor/companion/src/damagotchi/bubbles';
import { holiday } from '../../vendor/companion/src/psyche/holidays';
import { season } from '../../vendor/companion/src/psyche/seasons';
import type { Keep } from '../store/settings';
import type { Daemon } from './catalog';

export type { Bubble, Heard };

const DAY_NOTE = [0, 2, 4, 5, 7, 9, 11]; // Sunday C ... Saturday B, the companion's day note
const HEARD = 'bubbles.heard';

/** The same number for the same daemon on every phone, as its save's personality is in the companion. */
export const personalityOf = ({ id }: Pick<Daemon, 'id'>): number => Math.imul(id + 1, 2654435761) >>> 0;

const asleepAt = (hour: number): boolean => hour >= 23 || hour < 6;

/** What the rule is told. `lastSaid`: when anything was last said with it, if ever. Nothing here is fed or trained, so it never asks for either. */
export function inputOf(daemon: Pick<Daemon, 'id' | 'name'>, now: Date, lastSaid: number | null): BubbleInput {
  const day = holiday('CONTENT', now);
  return {
    personality: personalityOf(daemon),
    nickname: daemon.name,
    root: 60 + DAY_NOTE[now.getDay()],
    life: { fed: { today: 1, due: 1 }, watered: { today: 1, due: 1 }, trained: true, tired: asleepAt(now.getHours()) ? 'asleep' : 'awake', quietDays: 0 },
    hoursQuiet: lastSaid === null ? null : (now.getTime() - lastSaid) / 3.6e6,
    holiday: day && !day.quiet ? day.name : null,
    season: season('CONTENT', now),
  };
}

/** Bubbles from now on, for `hours`: the one showing now first, if any. Each slot is told the hour it is in, so that it dreams only at night. */
export function ahead(daemon: Pick<Daemon, 'id' | 'name'>, now: Date, lastSaid: number | null, hours = 3): Bubble[] {
  const out: Bubble[] = [];
  const end = now.getTime() + hours * 3.6e6;
  for (let s = slotOf(now).getTime(); s < end; s += SLOT_MIN * 60_000) {
    const slot = slotOf(new Date(s)); // past midnight the slots start again from it
    const b = bubbleInSlot(inputOf(daemon, slot, lastSaid), slot);
    if (b && Date.parse(b.until) > now.getTime()) out.push(b);
  }
  return out;
}

/**
 * The one to show now, if any: never one closed, and a speech key only once its voice is on this phone (`voiced`), so that a tap plays it
 * at once.
 */
export function showing(list: Bubble[], now: Date, closed: (id: string) => boolean, voiced: (b: Bubble) => boolean): Bubble | null {
  return list.find((b) => showingAt(b, now) && !closed(b.id) && (b.kind !== 'speak' || voiced(b))) ?? null;
}

/** Every bubble shown, newest first. */
export const heard = (keep: Keep): Heard[] => readHeard(keep.get(HEARD));

export function noteShown(keep: Keep, b: Bubble, now: Date, voiced: boolean): void {
  keep.set(HEARD, JSON.stringify(heardWith(heard(keep), b, now, voiced)));
}

export function noteHeard(keep: Keep, id: string, how: 'closed' | 'played'): void {
  keep.set(HEARD, JSON.stringify(markHeard(heard(keep), id, how)));
}

export const wasClosed = (keep: Keep, id: string): boolean => heard(keep).some((h) => h.id === id && h.closed);

/** Those of one daemon. */
export const heardBy = (keep: Keep, daemon: Pick<Daemon, 'id'>): Heard[] => heard(keep).filter((h) => h.id.startsWith(`${personalityOf(daemon)}:`));
