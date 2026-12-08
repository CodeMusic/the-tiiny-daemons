// A chat answer as it arrives: server-sent events, one line of JSON each (gateway/tiinygate/server.py, docs/tiiny-api.md).

/** `wasThinking`: all the text so far turned out to be thinking. */
export type Delta = { text?: string, thinking?: string, wasThinking?: true };
export type ReadOptions = { idleMs?: number, signal?: AbortSignal };

/** cut: the connection ended too soon. silent: nothing came for too long. told: the gateway said it failed. stopped: we did. */
export type CutKind = 'cut' | 'silent' | 'told' | 'stopped';

export class CutOff extends Error {
  override name = 'CutOff';
  constructor(readonly kind: CutKind, message: string = kind) {
    super(message);
  }
}

const IDLE_MS = 45_000; // the gateway sends a keep-alive every 15 s: three missed is a dropped connection, though Expo may never say so
const AFTER_MS = 2_000; // all the words have come; only [DONE] is awaited

/** Reads to the end of the answer. Throws a CutOff if it did not get there; what came before that has been handed over. */
export async function readSse(stream: ReadableStream<Uint8Array>, onDelta: (d: Delta) => void, options: ReadOptions = {}): Promise<void> {
  const { idleMs = IDLE_MS, signal } = options;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const split = new ThinkSplit(onDelta);
  let rest: Uint8Array<ArrayBufferLike> = new Uint8Array();
  let finished = false;

  /** True at [DONE]. */
  const line = (bytes: Uint8Array): boolean => {
    const text = decoder.decode(bytes).trim();
    if (!text.startsWith('data:')) return false;
    const data = text.slice(5).trim();
    if (data === '[DONE]') return true;
    const event = parsed(data);
    if (event?.error) throw new CutOff('told', String(event.error.message ?? event.error));
    const choice = event?.choices?.[0];
    if (!choice) return false;
    const { content, reasoning_content, reasoning } = choice.delta ?? {};
    const thought = reasoning_content || reasoning;
    if (thought && typeof thought === 'string') {
      split.thought = true;
      onDelta({ thinking: thought });
    }
    if (content && typeof content === 'string') split.feed(content);
    if (choice.finish_reason) finished = true;
    return false;
  };

  try {
    while (true) {
      const { done, value } = await within(() => reader.read(), finished ? Math.min(AFTER_MS, idleMs) : idleMs, signal);
      if (done) {
        if (line(rest) || finished) return;
        throw new CutOff('cut');
      }
      // Split into lines as bytes, so that a character is never decoded in two halves.
      let bytes = join(rest, value);
      for (let end; (end = bytes.indexOf(10)) >= 0; bytes = bytes.subarray(end + 1)) {
        if (line(bytes.subarray(0, end))) return;
      }
      rest = bytes;
    }
  } catch (e) {
    const why = e instanceof CutOff ? e : new CutOff('cut');
    if (!finished || why.kind === 'told') throw why;
  } finally {
    split.end();
    reader.cancel().catch(() => {});
  }
}

/** work's result, unless the time runs out or the signal comes first: neither is left to fetch, which may never answer. */
export async function within<T>(work: () => Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  let off = () => {};
  const over = new Promise<never>((_, fail) => {
    const stop = () => fail(new CutOff('stopped'));
    const timer = setTimeout(() => fail(new CutOff('silent')), ms);
    signal?.addEventListener('abort', stop);
    off = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    };
    if (signal?.aborted) stop();
  });
  over.catch(() => {});
  try {
    if (signal?.aborted) return await over;
    return await Promise.race([work(), over]);
  } finally {
    off();
  }
}

function join(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (!a.length) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

function parsed(data: string): any {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

const OPEN = '<think>';
const CLOSE = '</think>';

/**
 * Takes <think>...</think> out of the words, wherever the pieces break. It opens only before the first words of the answer. Some
 * models are begun inside it, and only close it: then all the words so far were thinking. A tag an answer speaks of stays there.
 */
class ThinkSplit {
  thought = false; // there has been thinking: a </think> from here on is only spoken of
  #held = ''; // the end of what came, if it may be the start of a tag
  #inside = false;
  #said = ''; // the answer so far

  constructor(readonly onDelta: (d: Delta) => void) {}

  feed(piece: string): void {
    let text = this.#held + piece;
    this.#held = '';
    while (true) {
      const opens = !this.#inside && !this.#said && text.trimStart().startsWith(OPEN);
      const at = text.indexOf(opens ? OPEN : CLOSE);
      if (at < 0) break;
      const before = text.slice(0, at);
      if (opens) this.#inside = true;
      else if (this.#inside) this.#close(before);
      else if (this.#ends(before)) this.#turn(before);
      else this.#give(before + CLOSE);
      text = text.slice(at + (opens ? OPEN : CLOSE).length);
    }
    const held = Math.max(ending(text, CLOSE), this.#inside || this.#said ? 0 : ending(text, OPEN));
    this.#give(text.slice(0, text.length - held));
    this.#held = text.slice(text.length - held);
  }

  end(): void {
    this.#give(this.#held);
    this.#held = '';
  }

  #close(thinking: string): void {
    this.#give(thinking);
    this.#inside = false;
    this.thought = true;
  }

  /** Whether a </think> after this is one that nothing here opened: none before it, and not in code, where a ` is yet to close. */
  #ends(before: string): boolean {
    const all = this.#said + before;
    return !all.trim() || (!this.thought && !all.includes(OPEN) && all.split('`').length % 2 === 1);
  }

  #turn(before: string): void {
    this.#give(before);
    if (this.#said) this.onDelta({ wasThinking: true });
    this.#said = '';
    this.thought = true;
  }

  #give(text: string): void {
    if (this.#inside) {
      if (text) this.onDelta({ thinking: text });
      return;
    }
    const words = this.#said ? text : text.trimStart();
    if (!words) return;
    this.#said += words;
    this.onDelta({ text: words });
  }
}

/** How much of the end of text could be the start of tag. */
function ending(text: string, tag: string): number {
  let n = Math.min(tag.length - 1, text.length);
  while (n > 0 && !text.endsWith(tag.slice(0, n))) n--;
  return n;
}
