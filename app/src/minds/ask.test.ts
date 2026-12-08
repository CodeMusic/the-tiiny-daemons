import { describe, expect, it } from 'vitest';
import { Gateway, GatewayError } from '../net/gateway';
import { askGateway, whatWentWrong, type Heard, type Question } from './ask';

const question: Question = { system: 'Be brief.', shortSystem: '', messages: [{ role: 'user', content: 'Hi' }], model: 'm', task: 'quick', thinking: false };
const sse = (...events: unknown[]) => events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
const words = (content: string) => ({ choices: [{ delta: { content } }] });

type Call = { body: any, headers: any, signal: AbortSignal };
const HEALTHY = () => new Response('{"ok":true,"gateway":"tiiny-daemons"}');
function gateway(reply: (c: Call) => Response | Promise<Response>, health: () => Response | Promise<Response> = HEALTHY) {
  const calls: Call[] = [];
  const g = new Gateway('http://localhost:1', 'k', {
    fetch: async (url, init) => {
      if (url.endsWith('/health')) return health();
      const c = { body: JSON.parse(String(init.body)), headers: init.headers, signal: init.signal as AbortSignal };
      calls.push(c);
      return reply(c);
    },
  });
  return { g, calls };
}
const answer = (text: string, mind = 'tiiny') => new Response(text, { headers: { 'X-Mind': mind, 'Content-Type': 'text/event-stream' } });
const never = new AbortController().signal;

describe('askGateway', () => {
  it('asks, hands over the pieces and who gives them, and gives back the whole', async () => {
    const { g, calls } = gateway(() => answer(sse(words('Hel'), words('lo'), '[DONE]'), 'Den PC'));
    const heard: Heard[] = [];
    expect(await askGateway(g, 'home')(question, (d) => heard.push(d), never)).toEqual({ text: 'Hello', by: 'Den PC' });
    expect(heard).toEqual([{ by: 'Den PC' }, { text: 'Hel' }, { text: 'lo' }]);
    expect(calls[0].body).toEqual({ model: 'm', stream: true, thinking_enabled: false, messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }] });
    expect(calls[0].headers).toMatchObject({ 'X-Allow': 'home', 'X-Task': 'quick' });
  });

  it('sends no system message, model or thinking switch when there is none', async () => {
    const { g, calls } = gateway(() => answer(sse(words('Hi'), '[DONE]')));
    await askGateway(g, 'tiiny')({ ...question, system: '', model: '', thinking: undefined }, () => {}, never);
    expect(calls[0].body).toEqual({ stream: true, messages: [{ role: 'user', content: 'Hi' }] });
  });

  it('gives up on a gateway that never begins', async () => {
    const { g, calls } = gateway(() => new Promise(() => {}));
    await expect(askGateway(g, 'home', { beginMs: 20 })(question, () => {}, never)).rejects.toMatchObject({ kind: 'silent' });
    expect(calls[0].signal.aborted).toBe(true);
  });

  it('gives up soon on a gateway that cannot be found, however its request hangs', async () => {
    const ways = [() => new Promise<Response>(() => {}), () => { throw new TypeError('no'); }, () => new Response('sign in to this Wi-Fi')];
    for (const health of ways) {
      const { g, calls } = gateway(() => new Promise(() => {}), health);
      await expect(askGateway(g, 'home', { reachMs: 20 })(question, () => {}, never)).rejects.toMatchObject({ name: 'GatewayError', status: 0 });
      expect(calls[0].signal.aborted).toBe(true);
    }
  });

  it('waits for one that is there but slow', async () => {
    const { g } = gateway(() => new Promise((ok) => setTimeout(() => ok(answer(sse(words('Hi'), '[DONE]'))), 60)));
    expect((await askGateway(g, 'home', { reachMs: 20 })(question, () => {}, never)).text).toBe('Hi');
  });

  it('once an answer has begun, it no longer matters whether the gateway was found', async () => {
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        await new Promise((ok) => setTimeout(ok, 60));
        c.enqueue(new TextEncoder().encode(sse(words('Hi'), '[DONE]')));
      },
    });
    const { g } = gateway(() => new Response(body), () => new Promise(() => {}));
    expect((await askGateway(g, 'home', { reachMs: 20 })(question, () => {}, never)).text).toBe('Hi');
  });

  it('leaves out of the answer what turned out to be thinking', async () => {
    const { g } = gateway(() => answer(sse(words('Hm.\n'), words('</think>\n\nYes'), '[DONE]')));
    expect((await askGateway(g, 'home')(question, () => {}, never)).text).toBe('Yes');
  });

  it('stops at once before the answer begins, and after, and lets the connection go', async () => {
    for (const reply of [() => new Promise<Response>(() => {}), () => new Response(new ReadableStream<Uint8Array>())]) {
      const { g, calls } = gateway(reply);
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 10);
      await expect(askGateway(g, 'home')(question, () => {}, stop.signal)).rejects.toMatchObject({ kind: 'stopped' });
      expect(calls[0].signal.aborted).toBe(true);
    }
  });

  it('a refusal is a GatewayError', async () => {
    const { g } = gateway(() => new Response('{"error":"the Tiiny did not answer"}', { status: 502 }));
    await expect(askGateway(g, 'home')(question, () => {}, never)).rejects.toMatchObject({ status: 502 });
  });
});

describe('whatWentWrong', () => {
  it('says each in words, and never what is underneath', () => {
    const all = [new GatewayError(0, 'x'), new GatewayError(502, 'x'), new GatewayError(413, 'x'), new Error('raw secret')].map(whatWentWrong);
    expect(new Set(all).size).toBe(all.length);
    expect(all.join(' ')).not.toMatch(/secret/);
  });
});
