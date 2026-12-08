// Each daemon has one conversation, which is there whenever it is gone back to.
import type { Chats, Thread } from '../store/chats';
import type { Daemon } from './catalog';

const key = (daemon: Daemon): string => String(daemon.id); // a name may be changed, a number never is

export const talksWith = (chats: Chats, daemon: Daemon): Thread[] => chats.threads('daemons', key(daemon));

/** Null until something has been said in it. */
export const talkWith = (chats: Chats, daemon: Daemon): Thread | null => talksWith(chats, daemon)[0] ?? null;

/** The conversation to say something in, begun if need be. */
export const beginTalk = (chats: Chats, daemon: Daemon, model: string): number =>
  talkWith(chats, daemon)?.id ?? chats.newThread({ mode: 'daemons', daemon: key(daemon), title: daemon.name, model });

const gates = new Map<number, { busy: boolean }>();

/** Busy while words to this daemon are on their way, though another has been looked at meanwhile (commands/run.ts). */
export function gateOf(daemon: Daemon): { busy: boolean } {
  const gate = gates.get(daemon.id) ?? { busy: false };
  gates.set(daemon.id, gate);
  return gate;
}
