// A chat answer as it arrives: server-sent events, one line of JSON each (gateway/tiinygate/server.py, docs/tiiny-api.md).

export type Delta = { text?: string, thinking?: string };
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
    if (thought && typeof thought === 'string') onDelta({ thinking: thought });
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
 * Takes <think>...</think> out of the words, wherever the pieces break. It counts only where a line begins, as models write it:
 * an answer about the tag itself stays an answer.
 */
class ThinkSplit {
  #held = ''; // the end of what came, if it may be the start of a tag
  #inside = false;
  #begun = false;
  #lineStart = true;

  constructor(readonly onDelta: (d: Delta) => void) {}

  feed(piece: string): void {
    let text = this.#held + piece;
    this.#held = '';
    for (let at; (at = this.#tag(text)) >= 0;) {
      this.#give(text.slice(0, at));
      text = text.slice(at + (this.#inside ? CLOSE : OPEN).length);
      this.#inside = !this.#inside;
    }
    const held = ending(text, this.#inside ? CLOSE : OPEN);
    this.#give(text.slice(0, text.length - held));
    this.#held = text.slice(text.length - held);
  }

  end(): void {
    this.#give(this.#held);
    this.#held = '';
  }

  #tag(text: string): number {
    if (this.#inside) return text.indexOf(CLOSE);
    for (let at = text.indexOf(OPEN); at >= 0; at = text.indexOf(OPEN, at + 1)) {
      if (blankLine(text.slice(0, at), this.#lineStart)) return at;
    }
    return -1;
  }

  #give(text: string): void {
    if (this.#inside) {
      if (text) this.onDelta({ thinking: text });
      return;
    }
    this.#lineStart = blankLine(text, this.#lineStart);
    const words = this.#begun ? text : text.trimStart();
    if (!words) return;
    this.#begun = true;
    this.onDelta({ text: words });
  }
}

/** Whether the line that text ends on is blank so far; `before`, whether it was already. */
function blankLine(text: string, before: boolean): boolean {
  const nl = text.lastIndexOf('\n');
  return (nl >= 0 || before) && !text.slice(nl + 1).trim();
}

/** How much of the end of text could be the start of tag. */
function ending(text: string, tag: string): number {
  let n = Math.min(tag.length - 1, text.length);
  while (n > 0 && !text.endsWith(tag.slice(0, n))) n--;
  return n;
}
