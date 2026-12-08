// From what a person typed to a command being run. Only a person's own words may start one, never a model's, and that is so by how
// this is made: everything here takes `Typed`, which is a string that only the box a person types in (screens/Composer.tsx) makes, and
// hands over only when Send is pressed. Nothing that deals with answers comes near this file.
import type { Gateway, HomeCommand, Job } from '../net/gateway';
import { within } from '../net/sse';
import { first, fits, type When } from './match';
import type { Runs } from './runs';

declare const byHand: unique symbol;
/** What a person typed, and pressed Send on. Never make one of anything else. */
export type Typed = string & { readonly [byHand]: true };

/**
 * A command built into the app. To add one, put it in PHONE_COMMANDS: Settings lists it, and Chat asks and runs it, by themselves.
 * Its id starts with "phone:", which no command of the home computer's can. Long work is a job on the gateway:
 * `run: (rest, ctx) => ctx.job(() => ctx.gateway.startSong(...))` puts a bubble in the conversation that follows it and shows what it
 * makes; whatever comes before the job (a question to a model, say) goes inside, so that the bubble is there meanwhile.
 * One with `daemon` is only for talking with a daemon.
 */
export type PhoneCommand = When & { id: `phone:${string}`, name: string, confirm: boolean, daemon?: boolean, run(rest: string, ctx: PhoneContext): void };
/** `text` is all that was typed; `daemon` is who is being talked with, or ""; `song` begins the song that was settled on, if one was. */
export type PhoneContext = { text: string, thread: number, daemon: string, gateway: Gateway, job(start: () => Promise<Job>): void, song?: () => void };
export type Command = HomeCommand | PhoneCommand;

/** A song to order (song/). What it is to be has been shown, and said yes to, by the time it is run. DRAFT name. */
export const SONG_COMMAND: PhoneCommand = {
  id: 'phone:song', name: 'Make a song', match: 'any', confirm: true, daemon: true,
  rules: [{ test: 'starts', words: 'sing' }, { test: 'contains', words: 'make a song' }, { test: 'contains', words: 'write a song' }, { test: 'contains', words: 'sing me' }],
  run: (_, { song }) => song?.(),
};

export const PHONE_COMMANDS: PhoneCommand[] = [SONG_COMMAND];

const MOST = 4000; // letters in a message the home computer will take for a command
const FRESH_MS = 4000;

/** The commands to look through: the home computer's (null: not known), then the phone's, less those off for this phone. `daemon`: one is being talked with. */
export const usable = (home: HomeCommand[] | null, off: string[], phone: PhoneCommand[] = PHONE_COMMANDS, daemon = true): Command[] =>
  [...(home ?? []).filter((c) => daemon || !c.does), ...phone.filter((c) => daemon || !c.daemon)].filter((c) => !off.includes(c.id));

export type Choice = 'run' | 'chat' | 'cancel';
type How = {
  /** The commands as last known, and as they are now: the owner may have changed one since. */
  commands: Command[], fresh(): Promise<Command[]>, freshMs?: number,
  /** The same one each time: busy while something is being sent, when Send does nothing. */
  gate: { busy: boolean },
  ask(command: Command, said: Typed): Promise<Choice>, chat(said: Typed): void, run(command: Command, said: Typed): void,
};

/** What Send does. False: it was thought better of, or something is being sent already; the words are still to be sent. */
export async function sendTyped(said: Typed, { commands, fresh, freshMs = FRESH_MS, gate, ask, chat, run }: How): Promise<boolean> {
  if (gate.busy) return false;
  gate.busy = true;
  try {
    let command = fitting(commands, said);
    if (command && !onPhone(command)) {
      const now = await within(fresh, freshMs).catch(() => commands.filter(onPhone)); // no home, no commands of home's
      command = fitting(now, said);
    }
    const choice = !command ? 'chat' : command.confirm ? await ask(command, said) : 'run';
    if (choice === 'cancel') return false;
    if (command && choice === 'run') run(command, said);
    else chat(said);
    return true;
  } finally {
    gate.busy = false;
  }
}

export const onPhone = (command: Command): command is PhoneCommand => 'run' in command;

/** Whether it is for a song, which is settled on first (song/asking.ts). */
export const forSong = (command: Command): boolean => (onPhone(command) ? command.id === SONG_COMMAND.id : command.does === 'song');

const fitting = (commands: Command[], said: Typed): Command | undefined =>
  first(commands.filter((c) => onPhone(c) || said.length <= MOST), said)?.command;

/** What stays in the box once this is sent: whatever was typed after it meanwhile. */
export function left(draft: string, sent: Typed): string {
  const now = draft.trimStart();
  return now.startsWith(sent) ? now.slice(sent.length).trimStart() : draft;
}

type Where = { thread: number, daemon: string, gateway: Gateway, runs: Runs, song?: () => void, experiments?: boolean };

/** Runs it, in a bubble that follows its job. `daemon` is who is being talked with, or "". */
export function runCommand(command: Command, text: Typed, { thread, daemon, gateway, runs, song, experiments }: Where): void {
  const rest = fits(command, text);
  if (rest === null) return;
  const job = (start: () => Promise<Job>) => runs.begin(thread, text, command.name, start);
  if (onPhone(command)) command.run(rest, { text, thread, daemon, gateway, job, song });
  else if (command.does === 'song') song?.();
  else job(() => gateway.startCommand(command.id, text, daemon, experiments));
}
