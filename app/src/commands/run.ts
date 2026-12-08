// From what a person typed to a command being run. Only a person's own words may start one, never a model's, and that is so by how
// this is made: everything here takes `Typed`, which is a string that only the box a person types in (screens/Composer.tsx) makes, and
// hands over only when Send is pressed. Nothing that deals with answers comes near this file.
import type { Gateway, HomeCommand, Job } from '../net/gateway';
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
 */
export type PhoneCommand = When & { id: `phone:${string}`, name: string, confirm: boolean, run(rest: string, ctx: PhoneContext): void };
/** `text` is all that was typed; `daemon` is who is being talked with, or "". */
export type PhoneContext = { text: string, thread: number, daemon: string, gateway: Gateway, job(start: () => Promise<Job>): void };
export type Command = HomeCommand | PhoneCommand;

export const PHONE_COMMANDS: PhoneCommand[] = [];

const MOST = 4000; // letters in a message the home computer will take for a command

/** The commands to look through: the home computer's (null: not known), then the phone's, less those off for this phone. */
export const usable = (home: HomeCommand[] | null, off: string[], phone: PhoneCommand[] = PHONE_COMMANDS): Command[] =>
  [...(home ?? []), ...phone].filter((c) => !off.includes(c.id));

export type Choice = 'run' | 'chat' | 'cancel';
type How = { commands: Command[], ask(command: Command, said: Typed): Promise<Choice>, chat(said: Typed): void, run(command: Command, said: Typed): void };

/** What Send does. False: it was thought better of, and the words are still to be sent. */
export async function sendTyped(said: Typed, { commands, ask, chat, run }: How): Promise<boolean> {
  const command = first(commands.filter((c) => 'run' in c || said.length <= MOST), said)?.command;
  const choice = !command ? 'chat' : command.confirm ? await ask(command, said) : 'run';
  if (choice === 'cancel') return false;
  if (command && choice === 'run') run(command, said);
  else chat(said);
  return true;
}

/** Runs it, in a bubble that follows its job. `daemon` is who is being talked with, or "". */
export function runCommand(command: Command, text: Typed, { thread, daemon, gateway, runs }: { thread: number, daemon: string, gateway: Gateway, runs: Runs }): void {
  const rest = fits(command, text);
  if (rest === null) return;
  const job = (start: () => Promise<Job>) => runs.begin(thread, text, command.name, start);
  if ('run' in command) command.run(rest, { text, thread, daemon, gateway, job });
  else job(() => gateway.startCommand(command.id, text, daemon));
}
