// How a question is put, whoever answers it, and the way that goes through the gateway.
import { GatewayError, type Allow, type ChatMessage, type Gateway, type Task } from '../net/gateway';
import { CutOff, readSse, within, type Delta } from '../net/sse';
import { PhoneFault } from './phone';

export type Turn = { role: 'user' | 'assistant', content: string };
/** `shortSystem` is for a mind too small for `system`. `model` "" is whichever; `thinking` undefined is the model's own way. `maxTokens` and `temperature` (undefined is the model's own) are not the phone's AI's to keep to. */
export type Question = { system: string, shortSystem: string, messages: Turn[], model: string, task: Task, thinking?: boolean, maxTokens?: number, temperature?: number };
/** A piece of an answer; `by`, said once as it begins, is who gives it ("tiiny", "phone", or another mind's name). */
export type Heard = Delta & { by?: string };
export type AskMind = (question: Question, onDelta: (d: Heard) => void, signal: AbortSignal) => Promise<{ text: string, by: string }>;

const BEGIN_MS = 120_000; // the gateway may take about 100 s choosing who answers, and says nothing meanwhile
const REACH_MS = 6_000; // but says at once that it is there

export const askGateway = (gateway: Gateway, allow: Allow, { beginMs = BEGIN_MS, reachMs = REACH_MS } = {}): AskMind => async (question, onDelta, signal) => {
  const { system, model, thinking, task, maxTokens, temperature } = question;
  const messages: ChatMessage[] = [...(system ? [{ role: 'system' as const, content: system }] : []), ...question.messages];
  const request = { messages, ...(model ? { model } : {}), ...(thinking === undefined ? {} : { thinking_enabled: thinking }), ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }), ...(temperature === undefined ? {} : { temperature }) };
  const connection = new AbortController();
  try {
    const { mind, body } = await within(() => Promise.race([
      gateway.chat(request, { allow, task, signal: connection.signal }),
      gateway.found(reachMs).then(() => new Promise<never>(() => {})), // there: only its answer is waited for
    ]), beginMs, signal);
    const by = mind ?? '';
    onDelta({ by });
    let text = '';
    await readSse(body, (d) => {
      text = (d.wasThinking ? '' : text) + (d.text ?? '');
      onDelta(d);
    }, { signal });
    return { text, by };
  } finally {
    connection.abort(); // ended, stopped or given up on: the gateway is told by the connection closing
  }
};

const ONCE_MS = 180_000;

/** One answer, all at once, for something other than a conversation; null if none came, whatever went wrong, it was stopped, or it took too long or too many letters (with any thinking). */
export async function askOnce(ask: AskMind, question: Question, { ms = ONCE_MS, most = Infinity, signal }: { ms?: number, most?: number, signal?: AbortSignal } = {}): Promise<{ text: string, by: string } | null> {
  const stop = new AbortController();
  const end = () => stop.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener('abort', end);
  try {
    let got = 0;
    const heard = (d: Heard) => {
      got += (d.text?.length ?? 0) + (d.thinking?.length ?? 0);
      if (got > most) stop.abort();
    };
    const { text, by } = await within(() => ask(question, heard, stop.signal), ms, stop.signal);
    return text.trim() && text.length <= most ? { text: text.trim(), by } : null;
  } catch {
    return null;
  } finally {
    signal?.removeEventListener('abort', end);
    stop.abort();
  }
}

// DRAFT, all of them.
export const NO_WORDS = 'No answer came.';
const QUIET = 'The connection went quiet.';
const STOPPED = 'Stopped.';
const LOST = 'The connection was lost.';
const NO_GATEWAY = "Your home computer couldn't be reached.";
const NO_TIINY = "Your Tiiny didn't answer.";
const PHONE: Record<PhoneFault['kind'], string> = {
  unable: "This iPhone's own AI can't answer now.",
  refused: "Your Tiiny couldn't answer, and this iPhone's own AI wouldn't.",
  full: "Your Tiiny couldn't answer, and this iPhone's own AI ran out of room.",
  failed: "This iPhone's own AI stopped before it had finished.",
};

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
  if (e instanceof PhoneFault) return PHONE[e.kind];
  return LOST;
}
