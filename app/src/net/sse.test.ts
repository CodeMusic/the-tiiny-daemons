import { describe, expect, it } from 'vitest';
import { readSse, type Delta } from './sse';

const bytes = (s: string) => new TextEncoder().encode(s);
const event = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const said = (delta: object, finish_reason: string | null = null) => event({ choices: [{ index: 0, delta, finish_reason }] });
const END = said({}, 'stop') + 'data: [DONE]\n\n';

/** A stream of these pieces; left open at the end (and so silent) if `open`. */
function stream(pieces: (string | Uint8Array)[], { open = false, fail = false } = {}) {
  const seen = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pieces) c.enqueue(typeof p === 'string' ? bytes(p) : p);
      if (!open && !fail) c.close();
    },
    pull(c) { if (fail) c.error(new Error('the socket broke')); },
    cancel() { seen.cancelled = true; },
  });
  return { body, seen };
}

async function read(pieces: (string | Uint8Array)[], how: { open?: boolean, fail?: boolean, idleMs?: number, signal?: AbortSignal } = {}) {
  const got = { text: '', thinking: '', error: null as any, cancelled: false };
  const { body, seen } = stream(pieces, how);
  const onDelta = (d: Delta) => {
    if (d.wasThinking) [got.thinking, got.text] = [got.thinking + got.text, ''];
    got.text += d.text ?? ''; got.thinking += d.thinking ?? '';
  };
  await readSse(body, onDelta, { idleMs: how.idleMs ?? 1000, signal: how.signal }).catch((e) => { got.error = e; });
  got.cancelled = seen.cancelled;
  return got;
}
const perByte = (s: string) => Array.from(bytes(s), (b) => new Uint8Array([b]));

describe('readSse: the words', () => {
  it('reads an event split across two chunks', async () => {
    const all = said({ content: 'Hello' });
    expect(await read([all.slice(0, 25), all.slice(25) + END])).toMatchObject({ text: 'Hello', error: null });
  });

  it('reads a character split across two chunks', async () => {
    const all = bytes(said({ content: 'café \u{1F98A}' }) + END);
    const at = all.indexOf(0xc3) + 1;
    expect(await read([all.slice(0, at), all.slice(at)])).toMatchObject({ text: 'café \u{1F98A}', error: null });
    expect((await read(perByte(said({ content: '\u{1F98A}' }) + END))).text).toBe('\u{1F98A}');
  });

  it('hands over each piece as it comes', async () => {
    const pieces: Delta[] = [];
    await readSse(stream([said({ content: 'a' }), said({ content: 'b' }), END]).body, (d) => pieces.push(d));
    expect(pieces).toEqual([{ text: 'a' }, { text: 'b' }]);
  });

  it('takes no space after data:, CRLF, keep-alives, a role alone, usage and noise', async () => {
    const all = ': keep-alive\n\n' + said({ role: 'assistant', content: null }) + 'data:{"choices":[{"delta":{"content":"Hi"}}]}\r\n\r\n'
      + 'event: x\nid: 1\n\ndata: {broken\n\ndata: null\n\ndata: {"choices":[null]}\n\n' + event({ choices: [], usage: {} }) + END;
    expect(await read([all])).toMatchObject({ text: 'Hi', error: null });
  });

  it('drops the blank lines an answer begins with', async () => {
    expect((await read([said({ content: '\n\n' }), said({ content: ' Hi\n\nthere' }), END])).text).toBe('Hi\n\nthere');
  });
});

describe('readSse: the end', () => {
  it('[DONE] ends it, though the connection stays open', async () => {
    expect(await read([said({ content: 'Hi' }) + 'data: [DONE]\n\n'], { open: true })).toMatchObject({ text: 'Hi', error: null, cancelled: true });
  });

  it('a finish_reason with no [DONE] is an end too, even without a last newline', async () => {
    expect(await read([said({ content: 'Hi' }) + said({}, 'stop').trimEnd()])).toMatchObject({ text: 'Hi', error: null });
    expect(await read([said({ content: 'Hi' }) + said({}, 'stop')], { fail: true })).toMatchObject({ text: 'Hi', error: null });
  });

  it('a stream with neither was cut off', async () => {
    expect((await read([said({ content: 'Hi' })])).error).toMatchObject({ kind: 'cut' });
    expect((await read(['<html>sign in to this Wi-Fi</html>'])).error).toMatchObject({ kind: 'cut' });
  });

  it('a connection that breaks was cut off', async () => {
    expect(await read([said({ content: 'Hi' })], { fail: true })).toMatchObject({ text: 'Hi', error: { kind: 'cut' } });
  });

  it("the gateway's error ends it, once, though it is sent twice, and even after a finish_reason", async () => {
    const wrong = event({ error: { message: 'the tiiny answered 503' } });
    expect(await read([said({ content: 'Hi' }) + wrong + wrong])).toMatchObject({ text: 'Hi', error: { kind: 'told', message: 'the tiiny answered 503' } });
    expect((await read([said({}, 'stop') + event({ error: 'plain' })])).error).toMatchObject({ kind: 'told', message: 'plain' });
  });

  it('no bytes at all for the idle limit is a dropped connection, and it is let go of', async () => {
    expect(await read([said({ content: 'Hi' })], { open: true, idleMs: 30 })).toMatchObject({ text: 'Hi', error: { kind: 'silent' }, cancelled: true });
  });

  it('keep-alives are not silence', async () => {
    let n = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        await new Promise((ok) => setTimeout(ok, 25));
        c.enqueue(bytes(++n < 6 ? ': keep-alive\n\n' : said({ content: 'Hi' }) + END));
      },
    });
    let text = '';
    await readSse(body, (d) => { text += d.text ?? ''; }, { idleMs: 80 });
    expect(text).toBe('Hi');
  });

  it('a signal stops it at once, whether already given or given while it waits', async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 10);
    expect(await read([said({ content: 'Hi' })], { open: true, signal: stop.signal })).toMatchObject({ text: 'Hi', error: { kind: 'stopped' }, cancelled: true });
    expect(await read([said({ content: 'Hi' })], { open: true, signal: stop.signal })).toMatchObject({ text: '', error: { kind: 'stopped' } });
  });
});

describe('readSse: thinking', () => {
  it('reasoning_content and reasoning go to thinking', async () => {
    const all = said({ reasoning_content: 'Hm' }) + said({ reasoning: 'm.', content: null }) + said({ content: 'Yes' }) + END;
    expect(await read([all])).toMatchObject({ text: 'Yes', thinking: 'Hmm.' });
  });

  it('is not said twice by a model that gives both', async () => {
    expect((await read([said({ reasoning_content: 'Hm', reasoning: 'Hm' }) + END])).thinking).toBe('Hm');
  });

  it('<think> text goes to thinking', async () => {
    expect(await read([said({ content: '<think>Hm.</think>\n\nYes' }) + END])).toMatchObject({ text: 'Yes', thinking: 'Hm.' });
  });

  it('wherever its tags are split', async () => {
    const all = '\n<think>Hm < 3 </thin.</think>\n\nYes, a<b';
    expect(await read([...Array.from(all, (c) => said({ content: c })), END])).toMatchObject({ text: 'Yes, a<b', thinking: 'Hm < 3 </thin.' });
    for (let i = 1; i < all.length; i++) {
      expect(await read([said({ content: all.slice(0, i) }), said({ content: all.slice(i) }), END])).toMatchObject({ text: 'Yes, a<b', thinking: 'Hm < 3 </thin.' });
    }
  });

  it('never closed, all of it is thinking; cut off inside a tag, nothing is lost', async () => {
    expect(await read([said({ content: '<think>Hm' }) + END])).toMatchObject({ text: '', thinking: 'Hm' });
    expect(await read([said({ content: '<think>Hm</th' })])).toMatchObject({ text: '', thinking: 'Hm</th', error: { kind: 'cut' } });
    expect(await read([said({ content: 'Yes\n<thi' })])).toMatchObject({ text: 'Yes\n<thi' });
  });

  it('only counts before the first words of the answer', async () => {
    for (const text of ['One\n<think>Hm</think>Two', 'The <think> tag', 'So:\n```\n<think>\nHm\n```\nThe end', 'So:\n```\n<think>\nHm\n</think>\n```\nThe end']) {
      expect(await read([said({ content: text }) + END])).toMatchObject({ text, thinking: '' });
      expect(await read([...Array.from(text, (c) => said({ content: c })), END])).toMatchObject({ text, thinking: '' });
    }
    expect(await read([said({ content: '<think>A</think>\n<think>B</think>\nYes\n<think>no' }) + END])).toMatchObject({ text: 'Yes\n<think>no', thinking: 'AB' });
  });

  it('a </think> that nothing opened ends the thinking, which is all there was before it', async () => {
    for (const all of ['Hm, a < b.\n</think>\n\nYes', 'Hm, a < b.\n</think>Yes']) {
      expect(await read([said({ content: all }) + END])).toMatchObject({ text: 'Yes', thinking: 'Hm, a < b.\n' });
      for (let i = 1; i < all.length; i++) {
        expect(await read([said({ content: all.slice(0, i) }), said({ content: all.slice(i) }), END])).toMatchObject({ text: 'Yes', thinking: 'Hm, a < b.\n' });
      }
    }
    expect(await read([said({ content: '</think>\n\nYes' }) + END])).toMatchObject({ text: 'Yes', thinking: '' });
    expect(await read([said({ reasoning_content: 'Hm' }) + said({ content: '</think>\n\nYes' }) + END])).toMatchObject({ text: 'Yes', thinking: 'Hm' });
  });

  it('a </think> spoken of in an answer stays in it', async () => {
    const about = 'End it with `</think>` then.';
    expect(await read([said({ content: about }) + END])).toMatchObject({ text: about, thinking: '' });
    expect(await read([said({ content: '<think>Hm</think>It ends at </think>.' }) + END])).toMatchObject({ text: 'It ends at </think>.', thinking: 'Hm' });
    expect(await read([said({ content: 'Hm</think>It ends at </think>.' }) + END])).toMatchObject({ text: 'It ends at </think>.', thinking: 'Hm' });
    expect(await read([said({ reasoning_content: 'Hm' }) + said({ content: 'It ends at </think>.' }) + END])).toMatchObject({ text: 'It ends at </think>.', thinking: 'Hm' });
  });
});
