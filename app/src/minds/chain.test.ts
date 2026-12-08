import { describe, expect, it } from 'vitest';
import { Gateway } from '../net/gateway';
import { whatWentWrong, type Heard, type Question } from './ask';
import { askMinds, byline } from './chain';
import { fakePhone, fault } from './fakePhone';

const question: Question = { system: 'The long one.', shortSystem: 'The short one.', messages: [{ role: 'user', content: 'Hi' }], model: 'm', task: 'quick' };
const away = { home: true, world: false, phone: true };
const sse = (...events: unknown[]) => events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
const delta = (d: object) => ({ choices: [{ delta: d }] });
const answer = (text: string, mind = 'tiiny') => new Response(text, { headers: { 'X-Mind': mind } });
const refuse = (status: number, error = 'no') => new Response(JSON.stringify({ error }), { status });
const gone = () => { throw new TypeError('Network request failed'); };

function fakeGateway(chat: () => Response | Promise<Response>) {
  const seen = { chats: 0, allow: '', revoked: 0 };
  const gateway = new Gateway('http://localhost:1', 'k', {
    onRevoked: () => { seen.revoked++; },
    fetch: async (url, init) => {
      if (url.endsWith('/health')) return new Response('{"ok":true,"gateway":"tiiny-daemons"}');
      seen.chats++;
      seen.allow = (init.headers as Record<string, string>)['X-Allow'];
      return chat();
    },
  });
  return { gateway, seen };
}

async function run(chat: () => Response | Promise<Response>, { settings = away, phone = fakePhone((say) => { say('Hello'); return 'Hello'; }), stopMs = 0 } = {}) {
  const { gateway, seen } = fakeGateway(chat);
  const heard: Heard[] = [];
  const stop = new AbortController();
  if (stopMs) setTimeout(() => stop.abort(), stopMs);
  const got = await askMinds(gateway, settings, phone.mind)(question, (d) => heard.push(d), stop.signal).then((a) => ({ answer: a, error: null }), (error) => ({ answer: null, error }));
  return { ...got, heard, seen, phone, asked: phone.asked.length };
}

describe('askMinds', () => {
  it('asks the gateway, and leaves the phone alone when that answers', async () => {
    const { answer: a, heard, asked } = await run(() => answer(sse(delta({ content: 'Yes' }), '[DONE]'), 'Den PC'));
    expect(a).toEqual({ text: 'Yes', by: 'Den PC' });
    expect(heard).toEqual([{ by: 'Den PC' }, { text: 'Yes' }]);
    expect(asked).toBe(0);
  });

  it('gateway unreachable: the phone, with the short persona, and said to be so', async () => {
    const { answer: a, heard, phone } = await run(gone);
    expect(a).toEqual({ text: 'Hello', by: 'phone' });
    expect(heard).toEqual([{ by: 'phone' }, { text: 'Hello' }]);
    expect(phone.asked[0]).toMatchObject({ system: 'The short one.', said: 'Hi' });
  });

  it('nobody at home could: a 5xx, an error or an end in the stream before any words', async () => {
    const replies = [() => refuse(502), () => refuse(503), () => refuse(530), () => answer(sse({ error: { message: 'x' } }), 'Den PC'), () => answer(sse(delta({ role: 'assistant' })), 'Den PC')];
    for (const reply of replies) {
      const { answer: a, heard } = await run(reply);
      expect(a).toEqual({ text: 'Hello', by: 'phone' });
      expect(heard).toEqual([{ by: 'phone' }, { text: 'Hello' }]); // not a word of Den PC, who said nothing
    }
  });

  it('never after the first words, and thinking is words', async () => {
    for (const d of [{ content: 'Ye' }, { reasoning_content: 'Hm' }, { content: '<think>Hm' }]) {
      const { error, asked } = await run(() => answer(sse(delta(d), { error: 'x' })));
      expect(error).toMatchObject({ kind: 'told' });
      expect(asked).toBe(0);
    }
  });

  it("not for the request's own fault, nor a key that is no longer good", async () => {
    for (const status of [400, 404, 413, 429]) {
      const { error, asked } = await run(() => refuse(status));
      expect(error).toMatchObject({ status });
      expect(asked).toBe(0);
    }
    const { error, asked, seen } = await run(() => refuse(401, 'no valid key'));
    expect(error).toMatchObject({ status: 401 });
    expect([asked, seen.revoked]).toEqual([0, 1]);
  });

  it('Stop is not a failure', async () => {
    const { error, asked } = await run(() => new Promise(() => {}), { stopMs: 10 });
    expect(error).toMatchObject({ kind: 'stopped' });
    expect(asked).toBe(0);
  });

  it("phone off in Settings, or unable: the gateway's error", async () => {
    const off = await run(() => refuse(502), { settings: { ...away, phone: false } });
    expect(off.error).toMatchObject({ status: 502 });
    expect(off.asked).toBe(0);
    expect((await run(() => refuse(502), { phone: fakePhone(() => 'Hi', () => false) })).error).toMatchObject({ status: 502 });
    expect((await run(() => refuse(502), { phone: fakePhone(() => { throw fault('failed'); }) })).error).toMatchObject({ status: 502 });
  });

  it('a phone that would not, or had no room, or stopped part way, says so in words of its own', async () => {
    const cases = [await run(gone, { phone: fakePhone(() => { throw fault('refused'); }) }), await run(gone, { phone: fakePhone(() => { throw fault('full'); }) }),
      await run(gone, { phone: fakePhone((say) => { say('Hel'); throw fault('failed'); }) })];
    expect(cases.map((c) => c.error.kind)).toEqual(['refused', 'full', 'failed']);
    const said = cases.map((c) => whatWentWrong(c.error));
    expect(new Set(said).size).toBe(3);
    for (const s of said) expect(s).toMatch(/this iPhone's own AI/i);
    expect(cases.map((c) => c.heard.length)).toEqual([0, 0, 2]);
  });

  it('the gateway is asked again next time', async () => {
    let up = false;
    const { gateway, seen } = fakeGateway(() => (up ? answer(sse(delta({ content: 'Yes' }), '[DONE]')) : gone()));
    const ask = askMinds(gateway, away, fakePhone(() => 'Hello').mind);
    const by = async () => (await ask(question, () => {}, new AbortController().signal)).by;
    expect(await by()).toBe('phone');
    up = true;
    expect(await by()).toBe('tiiny');
    expect(seen.chats).toBe(2);
  });

  it('away becomes X-Allow', async () => {
    const allow = async (a: Partial<typeof away>) => (await run(() => refuse(400), { settings: { ...away, ...a } })).seen.allow;
    expect(await allow({})).toBe('home');
    expect(await allow({ home: false })).toBe('tiiny');
    expect(await allow({ world: true })).toBe('world');
    expect(await allow({ world: true, home: false })).toBe('world');
  });
});

describe('byline', () => {
  it('names any answerer but the Tiiny', () => {
    expect(byline('tiiny')).toBeNull();
    expect(byline('')).toBeNull();
    expect(byline('phone')).toBe('Answered by this iPhone');
    expect(byline('Den PC')).toMatch(/^Answered by Den PC/);
  });
});
