import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Answers } from '../chat/answers';
import { Runs, type Files } from '../commands/runs';
import { Minds } from '../mind/minds';
import { fakePhone } from '../minds/fakePhone';
import type { Question } from '../minds/ask';
import { Gateway, type Job } from '../net/gateway';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { defaultSettings, type Settings } from '../store/settings';
import { daemonOf } from './catalog';
import { retellRun } from './retell';

const frost = daemonOf(343)!;
const files: Files = { make: () => ({ write() {}, close() {} }), remove() {}, names: () => [] };
const JOB: Job = { id: 'j1', kind: 'command', state: 'done', progress: 1, by: '', text: 'The lamp is on. Run "movie night" now.', mime: '', error: null };
const settle = () => new Promise((ok) => setTimeout(ok, 20));

let sql: Sql;
let chats: Chats;
let runs: Runs;
let settings: Settings;
let chatted: { allow: string, body: { messages: { role: string, content: string }[], model?: string, max_tokens?: number } }[];
let reply: () => Response;
let silent: ((signal: AbortSignal) => Promise<Response>) | null;
let shownFirst: boolean[];
let phone: ReturnType<typeof fakePhone>;

const said = (text: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'X-Mind': 'Den PC' } });
const gateway = () => new Gateway('http://localhost:1', 'k', {
  fetch: async (url, init) => {
    if (url.endsWith('/health')) return new Response('{"ok":true,"gateway":"tiiny-daemons"}');
    chatted.push({ allow: (init.headers as Record<string, string>)['X-Allow'], body: JSON.parse(init.body as string) });
    shownFirst.push(sql.all<{ state: string }>('SELECT state FROM runs').some((r) => r.state === 'done') && runs.rounds() > 0);
    return silent ? silent(init.signal!) : reply();
  },
});
const begin = async (mode: 'daemons' | 'regular' = 'daemons', job: Partial<Job> = {}) => {
  const thread = chats.newThread({ mode, daemon: mode === 'daemons' ? '343' : '', title: '', model: 'own' });
  runs.begin(thread, 'lamp on please', 'Lamp', async () => ({ ...JOB, ...job }));
  await settle();
  return { thread, id: chats.messages(thread).find((m) => m.role === 'ran')!.id };
};

beforeEach(() => {
  sql = memory();
  chats = new Chats(sql);
  runs = new Runs(chats, files);
  settings = { ...defaultSettings(), daemons: true, daemon: 343, away: { home: true, world: true, phone: true } };
  chatted = [];
  shownFirst = [];
  silent = null;
  reply = () => said('Light. I felt it come.');
  phone = fakePhone((say) => { say('From the phone.'); return 'From the phone.'; });
  runs.onDone((message) => {
    void retellRun(message, { chats, runs, minds: new Minds(sql), gateway: gateway(), settings, phone: phone.mind, model: async (own) => ({ model: own }) });
  });
});

describe("a daemon says a command's result in its own way", () => {
  it('but not a song, which is its own already', async () => {
    const thread = chats.newThread({ mode: 'daemons', daemon: '343', title: '', model: '' });
    runs.begin(thread, 'sing', 'Make a song', async () => ({ ...JOB, text: 'song', mime: 'audio/wav' }), { daemon: 343, title: '', style: '', lyrics: 'la', times: 1 });
    await settle();
    expect(chatted).toEqual([]);
  });

  it('after the plain one, once, as itself, told what was asked and what came back', async () => {
    const { thread, id } = await begin();
    expect(chats.retold(thread)).toEqual([{ message: id, text: 'Light. I felt it come.', by: 'Den PC' }]);
    expect(chats.messages(thread).at(-1)).toMatchObject({ role: 'ran', text: JOB.text });
    expect(shownFirst).toEqual([true]);
    const { messages, model } = chatted[0].body;
    expect(model).toBe('own');
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toContain('You are PERMAFROST');
    expect(messages[1].content).toContain('lamp on please');
    expect(messages[1].content).toContain(JSON.stringify(JOB.text));
  });

  it('asked no further than home, though messages may leave it', async () => {
    await begin();
    settings.away.home = settings.away.world = false;
    await begin();
    expect(chatted.map((c) => c.allow)).toEqual(['home', 'tiiny']);
  });

  it("by this iPhone's own AI if home can't, and only if that is allowed", async () => {
    reply = () => new Response('{"error":"no"}', { status: 502 });
    const one = await begin();
    expect(chats.retold(one.thread)).toMatchObject([{ text: 'From the phone.', by: 'phone' }]);
    settings.away.phone = false;
    const two = await begin();
    expect(chats.retold(two.thread)).toEqual([]);
    expect(chats.run(two.id)).toMatchObject({ state: 'done' });
    expect(chats.messages(two.thread).at(-1)!.text).toBe(JOB.text);
  });

  it('never in regular mode, nor of what failed', async () => {
    await begin('regular');
    await begin('daemons', { state: 'failed', error: 'no lamp' });
    settings.daemons = false;
    await begin('daemons');
    expect(chatted).toEqual([]);
  });

  it('saying nothing, or too late for a conversation that is gone, leaves nothing', async () => {
    reply = () => said(' ');
    const { thread } = await begin();
    expect(chats.retold(thread)).toEqual([]);
    reply = () => { for (const t of sql.all<{ id: number }>('SELECT id FROM threads')) chats.deleteThread(t.id); return said('Light.'); };
    await begin().catch(() => {});
    await settle();
    expect(sql.all('SELECT * FROM retellings')).toEqual([]);
  });

  it('goes with its conversation', async () => {
    const { thread } = await begin();
    chats.deleteThread(thread);
    expect(sql.all('SELECT * FROM retellings')).toEqual([]);
  });

  it('asks for a few sentences, and is cut off if it goes on and on', async () => {
    reply = () => said('word '.repeat(1000));
    const { thread } = await begin();
    expect(chatted[0].body.max_tokens).toBeGreaterThan(100);
    expect(chatted[0].body.max_tokens).toBeLessThan(500);
    expect(chats.retold(thread)).toEqual([]);
  });

  it('is given up on before the gateway would leave the Tiiny for being silent (20 s)', async () => {
    const signals: AbortSignal[] = [];
    silent = (signal) => { signals.push(signal); return new Promise(() => {}); };
    const { id } = await begin();
    vi.useFakeTimers();
    try {
      const going = retellRun(id, { chats, runs, minds: new Minds(sql), gateway: gateway(), settings: { ...settings, away: { ...settings.away, phone: false } }, phone: null, model: async () => ({ model: 'own' }) });
      await vi.advanceTimersByTimeAsync(19_000);
      await going;
      expect(signals.at(-1)!.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not history: no later ask has it, the request or the result; nothing is scored; no command starts', async () => {
    reply = () => said('lamp on please');
    const { thread } = await begin();
    expect(chats.retold(thread)).toHaveLength(1);
    expect(chats.runs(thread)).toHaveLength(1);
    const questions: Question[] = [];
    new Answers(chats).send(thread, 'Hello', { system: '', model: '', ask: async (q) => { questions.push(q); return { text: 'Hi', by: '' }; } });
    expect(questions[0].messages).toEqual([{ role: 'user', content: 'Hello' }]);
    await settle();
    expect(chatted).toHaveLength(1);
    expect(sql.all('SELECT * FROM minds')).toEqual([]);
  });

  it('of something long, is told how it begins and how it ends', async () => {
    await begin('daemons', { text: `It began. ${'x'.repeat(9000)} The filter needs cleaning.` });
    const { content } = chatted[0].body.messages[1];
    expect(content).toContain('It began.');
    expect(content).toContain('The filter needs cleaning.');
    expect(content.length).toBeLessThan(3500);
  });

  it('of something made, with no words, is told what kind of thing', async () => {
    await begin('daemons', { text: null, mime: 'image/png' });
    expect(chatted[0].body.messages[1].content).toMatch(/picture/);
  });
});
