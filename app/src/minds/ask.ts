// How a question is put, whoever answers it, and the way that goes through the gateway.
import { GatewayError, type Allow, type ChatMessage, type Gateway, type Task } from '../net/gateway';
import { CutOff, readSse, within, type Delta } from '../net/sse';

export type Turn = { role: 'user' | 'assistant', content: string };
/** `shortSystem` is for a mind too small for `system`. `model` "" is whichever; `thinking` undefined is the model's own way. */
export type Question = { system: string, shortSystem: string, messages: Turn[], model: string, task: Task, thinking?: boolean };
/** A piece of an answer; `by`, said once as it begins, is who gives it ("tiiny", or another mind's name). */
export type Heard = Delta & { by?: string };
export type AskMind = (question: Question, onDelta: (d: Heard) => void, signal: AbortSignal) => Promise<{ text: string, by: string }>;

const BEGIN_MS = 120_000; // the gateway may take about 100 s choosing who answers, and says nothing meanwhile

export const askGateway = (gateway: Gateway, allow: Allow, { beginMs = BEGIN_MS } = {}): AskMind => async (question, onDelta, signal) => {
  const { system, model, thinking, task } = question;
  const messages: ChatMessage[] = [...(system ? [{ role: 'system' as const, content: system }] : []), ...question.messages];
  const request = { messages, ...(model ? { model } : {}), ...(thinking === undefined ? {} : { thinking_enabled: thinking }) };
  const connection = new AbortController();
  try {
    const { mind, body } = await within(() => gateway.chat(request, { allow, task, signal: connection.signal }), beginMs, signal);
    const by = mind ?? '';
    onDelta({ by });
    let text = '';
    await readSse(body, (d) => {
      text += d.text ?? '';
      onDelta(d);
    }, { signal });
    return { text, by };
  } finally {
    connection.abort(); // ended, stopped or given up on: the gateway is told by the connection closing
  }
};

// DRAFT, all of them.
export const NO_WORDS = 'No answer came.';
const QUIET = 'The connection went quiet.';
const STOPPED = 'Stopped.';
const LOST = 'The connection was lost.';
const NO_GATEWAY = "Your home computer couldn't be reached.";
const NO_TIINY = "Your Tiiny didn't answer.";

/** What became of an answer that did not finish, for the person who asked. */
export function whatWentWrong(e: unknown): string {
  if (e instanceof GatewayError) {
    if (e.status === 0) return NO_GATEWAY;
    return e.status >= 502 && e.status <= 504 ? NO_TIINY : `Your gateway couldn't do that (${e.status}).`;
  }
  if (e instanceof CutOff) {
    if (e.kind === 'stopped') return STOPPED;
    if (e.kind === 'silent') return QUIET;
    if (e.kind === 'told') return `The answer was cut off (${e.message.slice(0, 120)}).`;
  }
  return LOST;
}
