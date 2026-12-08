import { describe, expect, it } from 'vitest';
import { Gateway } from '../net/gateway';
import { askVoice } from './ask';

const away = { home: true, world: false, phone: true };
const WAV = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69, 1, 2]);
const never = new AbortController().signal;
const HEALTHY = () => new Response('{"ok":true,"gateway":"tiiny-daemons"}');
type Call = { body: any, headers: any, signal: AbortSignal };

function home(reply: () => Response | Promise<Response>, health: () => Response | Promise<Response> = HEALTHY) {
  const calls: Call[] = [];
  const gateway = new Gateway('http://localhost:1', 'k', {
    fetch: async (url, init) => {
      if (url.endsWith('/health')) return health();
      calls.push({ body: JSON.parse(String(init.body)), headers: init.headers, signal: init.signal as AbortSignal });
      return reply();
    },
  });
  return { gateway, calls };
}
const audio = (bytes: Uint8Array<ArrayBuffer> = WAV, headers: Record<string, string> = {}) => new Response(bytes, { headers: { 'X-Mind': 'tiiny', 'Content-Type': 'audio/mpeg', ...headers } });

describe('asking for a voice', () => {
  it('sends the words, the recipe and the model, and gives back what came and from whom', async () => {
    const { gateway, calls } = home(() => audio(WAV, { 'X-Mind': 'Den PC' }));
    const got = await askVoice(gateway, away)('Hello.', 'A bell.', 'the-model', never);
    expect(got).toEqual({ audio: WAV, ext: 'wav', by: 'Den PC' });
    expect(calls[0].body).toEqual({ model: 'the-model', input: 'Hello.', voice: 'default', response_format: 'wav', instructions: 'A bell.' });
  });
  it('makes every string sayable itself, whatever it is given', async () => {
    const { gateway, calls } = home(() => audio());
    await askVoice(gateway, away)('I am a DAEMON.', "A daemon's voice, daemon_like.", 'm', never);
    expect(calls[0].body).toMatchObject({ input: 'I am a Daymon.', instructions: "A daymon's voice, daymon like." });
  });
  it('goes only where Settings lets a chat go', async () => {
    const allow = async (part: Partial<typeof away>) => {
      const { gateway, calls } = home(() => audio());
      await askVoice(gateway, { ...away, ...part })('x', 'y', 'm', never);
      return calls[0].headers['X-Allow'];
    };
    expect([await allow({}), await allow({ home: false }), await allow({ world: true })]).toEqual(['home', 'tiiny', 'world']);
  });
  it('knows what came by its bytes, not its name', async () => {
    const ext = async (...b: number[]) => (await askVoice(home(() => audio(new Uint8Array([...b, ...Array(12).fill(0)]))).gateway, away)('x', 'y', 'm', never)).ext;
    expect([await ext(0x49, 0x44, 0x33), await ext(0xff, 0xfb), await ext(0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70), await ext(0x66, 0x4c, 0x61, 0x43)]).toEqual(['mp3', 'mp3', 'm4a', 'flac']);
  });
  it('is not content with what is no sound, or only part of it', async () => {
    const replies = [() => audio(new Uint8Array()), () => new Response('<html>sign in</html>'), () => audio(WAV, { 'Content-Length': '99' }), () => new Response('{"error":"x"}', { status: 503 })];
    for (const reply of replies) await expect(askVoice(home(reply).gateway, away)('x', 'y', 'm', never)).rejects.toThrow();
  });
  it('gives up soon on a gateway that is not there, and in the end on one that never begins or goes quiet', async () => {
    const quick = { beginMs: 40, reachMs: 10, idleMs: 20 };
    const hang = () => new Promise<Response>(() => {});
    const cases = [home(hang, hang), home(hang), home(() => new Response(new ReadableStream({ start(c) { c.enqueue(WAV); } })))];
    for (const { gateway, calls } of cases) {
      await expect(askVoice(gateway, away, quick)('x', 'y', 'm', never)).rejects.toThrow();
      expect(calls[0].signal.aborted).toBe(true);
    }
  });
  it('stops at once', async () => {
    const { gateway, calls } = home(() => new Promise(() => {}));
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 10);
    await expect(askVoice(gateway, away)('x', 'y', 'm', stop.signal)).rejects.toMatchObject({ kind: 'stopped' });
    expect(calls[0].signal.aborted).toBe(true);
  });
});
