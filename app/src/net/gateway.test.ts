import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanCode, ConnectError, findModels, Gateway, GatewayError, pair } from './gateway';

// A real server on this machine, answering as gateway/tiinygate/server.py does.
type Seen = { method: string; path: string; headers: IncomingMessage['headers']; body: string };
type Reply = (res: ServerResponse, seen: Seen) => void;

let server: Server;
let url: string;
let seen: Seen[];
let replies: Record<string, Reply>;

const json = (code: number, body: unknown): Reply => (res) => {
  res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
};
const HEALTH = json(200, { gateway: 'tiiny-daemons', version: 1 });
const MODEL = { id: 'Pretend/Model-1', display_name: 'Model-1', type: 'Image-Text-to-Text', size: 1000, status: 'running', progress: 100, npu_usage: 47 };

beforeEach(async () => {
  seen = [];
  replies = { 'GET /health': HEALTH };
  server = createServer(async (req, res) => {
    let body = '';
    for await (const piece of req) body += piece;
    const one = { method: req.method!, path: req.url!, headers: req.headers, body };
    seen.push(one);
    (replies[`${one.method} ${one.path}`] ?? json(404, { error: 'not found' }))(res, one);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((ok) => server.close(ok));
});

const failure = async (p: Promise<unknown>): Promise<any> => p.then(() => { throw new Error('it did not fail'); }, (e) => e);
const pairFailure = async (): Promise<ConnectError> => {
  const e = await failure(pair(url, 'ABCD-2345', 'iPhone', { timeoutMs: 300 }));
  expect(e).toBeInstanceOf(ConnectError);
  return e;
};

describe('pair', () => {
  it('asks whether it is a gateway, then gives the code and the name', async () => {
    replies['POST /pair'] = json(200, { key: 'a-key', kind: 'owner' });
    expect(await pair(url, ' abcd-23 45 ', 'iPhone')).toEqual({ key: 'a-key', kind: 'owner' });
    expect(seen.map((s) => s.path)).toEqual(['/health', '/pair']);
    expect(JSON.parse(seen[1].body)).toEqual({ code: 'ABCD2345', name: 'iPhone' });
    expect(seen[1].headers.authorization).toBeUndefined();
  });

  it('takes a code in any case, with spaces and hyphens, even ones a keyboard changed', () => {
    expect(cleanCode(' abcd-23 45\n')).toBe('ABCD2345');
    expect(cleanCode('ab–cd— 2345')).toBe('ABCD2345');
  });

  it('not-found: nobody is there', async () => {
    const gone = url;
    await new Promise((ok) => server.close(ok));
    const e = await failure(pair(gone, 'ABCD2345', 'iPhone'));
    expect(e).toBeInstanceOf(ConnectError);
    expect(e.kind).toBe('not-found');
    server = createServer().listen(0);
  });

  it('not-found: it never answers', async () => {
    replies['GET /health'] = () => {};
    expect((await pairFailure()).kind).toBe('not-found');
  });

  it('not-found: it begins an answer and stops', async () => {
    replies['GET /health'] = (res) => { res.writeHead(200, { 'Content-Length': '99' }); res.write('{'); };
    expect((await pairFailure()).kind).toBe('not-found');
  });

  it('not-found: a fetch that never settles, even when told to stop', async () => {
    const e = await failure(pair(url, 'ABCD2345', 'iPhone', { timeoutMs: 50, fetch: () => new Promise(() => {}) }));
    expect(e.kind).toBe('not-found');
  });

  it('not-gateway: a web page, another service, an error page, a redirect', async () => {
    const page: Reply = (res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>hello</html>');
    for (const r of [page, json(200, { gateway: 'other' }), json(200, null), json(200, []), json(404, { error: 'x' }),
      (res: ServerResponse) => res.writeHead(530).end('error 1033'),
      (res: ServerResponse) => res.writeHead(302, { Location: url + '/elsewhere' }).end()]) {
      replies['GET /health'] = r;
      expect((await pairFailure()).kind).toBe('not-gateway');
    }
    expect(seen.every((s) => s.path === '/health')).toBe(true); // the code went nowhere
  });

  it('bad-code: refused, or none typed', async () => {
    replies['POST /pair'] = json(403, { error: 'code not accepted' });
    expect((await pairFailure()).kind).toBe('bad-code');
    seen = [];
    expect((await failure(pair(url, ' - ', 'iPhone'))).kind).toBe('bad-code');
    expect(seen).toEqual([]);
  });

  it('too many tries says to wait', async () => {
    replies['POST /pair'] = json(429, { error: 'too many wrong codes; wait a while' });
    const e = await pairFailure();
    expect(e.kind).toBe('bad-code');
    expect(e.message).toMatch(/ten minutes/i);
    expect(e.message).toMatch(/too many/i);
  });

  it('a gateway that cannot pair now is not called a stranger', async () => {
    replies['POST /pair'] = json(503, { error: 'gateway cannot pair now' });
    expect((await pairFailure()).message).toMatch(/can't pair/);
  });

  it('a reply with no key is no pairing', async () => {
    for (const body of [{}, { key: '', kind: 'owner' }, { key: 'k', kind: 'king' }, null]) {
      replies['POST /pair'] = json(200, body);
      expect((await pairFailure()).kind).toBe('not-gateway');
    }
  });

  it('every kind has its own sentence', () => {
    const kinds = ['not-found', 'not-gateway', 'bad-code', 'tiiny-away'] as const;
    expect(new Set(kinds.map((k) => new ConnectError(k).message)).size).toBe(4);
  });
});

describe('findModels', () => {
  it('gives the models when the Tiiny is there', async () => {
    replies['GET /status'] = json(200, { tiiny: true, kind: 'owner', minds: [] });
    replies['GET /tiiny/models'] = json(200, { object: 'list', data: [MODEL] });
    expect(await findModels(new Gateway(url, 'k'))).toEqual([MODEL]);
  });

  it('tiiny-away: the gateway says so, and the models are not waited for', async () => {
    replies['GET /status'] = json(200, { tiiny: false, kind: 'owner', minds: [] });
    expect((await failure(findModels(new Gateway(url, 'k')))).kind).toBe('tiiny-away');
    expect(seen.map((s) => s.path)).toEqual(['/status']);
  });

  it('tiiny-away: it goes between the two', async () => {
    replies['GET /status'] = json(200, { tiiny: true, kind: 'owner', minds: [] });
    replies['GET /tiiny/models'] = json(502, { error: 'the Tiiny did not answer' });
    expect((await failure(findModels(new Gateway(url, 'k')))).kind).toBe('tiiny-away');
  });

  it('not-found: the gateway itself has gone', async () => {
    replies['GET /status'] = () => {};
    expect((await failure(findModels(new Gateway(url, 'k', { timeoutMs: 50 })))).kind).toBe('not-found');
  });
});

describe('Gateway', () => {
  it('sends its key, and reads each list', async () => {
    const g = new Gateway(url, 'a-key');
    replies['GET /status'] = json(200, { tiiny: true, kind: 'chat', minds: [] });
    replies['GET /tiiny/models'] = json(200, { object: 'list', data: [MODEL, null, {}] });
    replies['GET /tiiny/store'] = json(200, [{ model_id: 'Store/Model-2', status: 'not_downloaded' }]);
    replies['GET /tiiny/npu'] = json(200, { devices: [], npu: { status: 'ready' } });
    replies['GET /tiiny/agents'] = json(200, [{ id: 'tiinymusic', status: 'stopped' }]);
    replies['GET /tiiny/connectors'] = json(200, { connectors: [{ name: 'discord', connected: false }] });
    expect((await g.status()).kind).toBe('chat');
    expect(await g.models()).toEqual([MODEL]); // a row with no id is nothing to show or load
    expect((await g.store())[0].model_id).toBe('Store/Model-2');
    expect((await g.npu()).npu?.status).toBe('ready');
    expect((await g.agents())[0].id).toBe('tiinymusic');
    expect(await g.connectors()).toEqual([{ name: 'discord', connected: false }]);
    expect(seen.every((s) => s.headers.authorization === 'Bearer a-key')).toBe(true);
  });

  it('works the models by their ids, slash and all', async () => {
    const g = new Gateway(url, 'k');
    const ok = json(200, { ok: true });
    for (const p of ['POST /tiiny/models/Pretend/Model-1/download', 'POST /tiiny/models/Pretend/Model-1/start',
      'POST /tiiny/models/Pretend/Model-1/stop', 'DELETE /tiiny/models/Pretend/Model-1']) replies[p] = ok;
    await g.download(MODEL.id);
    await g.load(MODEL.id);
    await g.unload(MODEL.id);
    await g.remove(MODEL.id);
    expect(seen.length).toBe(4);
  });

  it('says what the gateway refused', async () => {
    replies['POST /tiiny/models/a/start'] = json(403, { error: 'owner phones only' });
    const e = await failure(new Gateway(url, 'k').load('a'));
    expect(e).toBeInstanceOf(GatewayError);
    expect(e.status).toBe(403);
    expect(e.message).toBe('owner phones only');
  });

  it('a reply it cannot read is a failure, not a list', async () => {
    replies['GET /tiiny/models'] = (res) => res.writeHead(200).end('<html>');
    expect(await failure(new Gateway(url, 'k').models())).toBeInstanceOf(GatewayError);
    replies['GET /tiiny/models'] = json(200, { data: 'x' });
    expect(await failure(new Gateway(url, 'k').models())).toBeInstanceOf(GatewayError);
  });

  it('never puts the key in an error', async () => {
    const g = new Gateway(url, 'secret-key', { fetch: async () => { throw new Error('Bearer secret-key'); } });
    const e = await failure(g.status());
    expect(e.status).toBe(0);
    expect(JSON.stringify(e) + e.message + e.stack + String(e.cause)).not.toContain('secret-key');
    expect(JSON.stringify(g)).not.toContain('secret-key');
  });

  it('a key the gateway no longer knows is told of, whichever call met it', async () => {
    let told = 0;
    const g = new Gateway(url, 'k', { onRevoked: () => { told += 1; } });
    replies['GET /status'] = json(401, { error: 'no valid key' });
    replies['POST /v1/chat/completions'] = json(401, { error: 'no valid key' });
    expect((await failure(g.status())).status).toBe(401);
    expect((await failure(g.chat({ messages: [] }))).status).toBe(401);
    expect(told).toBe(2);
  });

  it('a 401 from something in between forgets nothing', async () => {
    let told = 0;
    const g = new Gateway(url, 'k', { onRevoked: () => { told += 1; } });
    replies['GET /status'] = (res) => res.writeHead(401).end('<html>Sign in to this Wi-Fi</html>');
    await failure(g.status());
    expect(told).toBe(0);
  });

  it('chat gives the words as they come, and who is answering', async () => {
    let finish = () => {};
    replies['POST /v1/chat/completions'] = (res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Mind': 'DAEMONS home' });
      res.write('data: one\n\n');
      finish = () => res.end('data: two\n\n');
    };
    const got = await new Gateway(url, 'k').chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], thinking_enabled: false },
      { allow: 'world', task: 'quick' });
    expect(got.mind).toBe('DAEMONS home');
    const reader = got.body.getReader();
    const text = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await text()).toContain('one'); // before the answer has finished
    finish();
    expect(await text()).toContain('two');
    expect(JSON.parse(seen[0].body)).toEqual({ model: 'm', messages: [{ role: 'user', content: 'hi' }], thinking_enabled: false, stream: true });
    expect(seen[0].headers['x-allow']).toBe('world');
    expect(seen[0].headers['x-task']).toBe('quick');
  });

  it('chat says nothing it was not told, and can be stopped', async () => {
    let hungUp = () => {};
    const left = new Promise<void>((ok) => { hungUp = ok; });
    replies['POST /v1/chat/completions'] = (res) => { res.writeHead(200); res.write('data: one\n\n'); res.on('close', hungUp); };
    const stop = new AbortController();
    const got = await new Gateway(url, 'k').chat({ messages: [] }, { signal: stop.signal });
    expect(got.mind).toBeNull();
    expect(seen[0].headers['x-allow']).toBeUndefined();
    expect(seen[0].headers['x-task']).toBeUndefined();
    stop.abort();
    await left;
  });

  it('a chat that takes long to begin is waited for', async () => {
    replies['POST /v1/chat/completions'] = (res) => { setTimeout(() => res.writeHead(200).end('data: x\n\n'), 120); };
    await expect(new Gateway(url, 'k', { timeoutMs: 40 }).chat({ messages: [] })).resolves.toBeTruthy();
  });

  it('speech gives the sound, its type and who spoke', async () => {
    replies['POST /v1/audio/speech'] = (res) => res.writeHead(200, { 'Content-Type': 'audio/wav', 'X-Mind': 'tiiny' }).end('RIFF');
    const got = await new Gateway(url, 'k').speech({ model: 'v', input: 'Hello.', voice: 'x' }, { allow: 'tiiny' });
    expect([got.mind, got.type]).toEqual(['tiiny', 'audio/wav']);
    expect(await new Response(got.body).text()).toBe('RIFF');
  });

  it('a song is started, then asked after', async () => {
    const job = { id: 'j1', kind: 'song', state: 'queued', progress: 0, by: null, text: null, mime: null, error: null };
    replies['POST /jobs/song'] = json(202, job);
    replies['GET /jobs/j1'] = json(200, { ...job, state: 'making' });
    const g = new Gateway(url, 'k');
    expect((await g.startSong({ lyrics: 'la', seconds: 30 }, { allow: 'home' })).id).toBe('j1');
    expect(seen[0].headers['x-allow']).toBe('home');
    expect((await g.job('j1')).state).toBe('making');
  });
});

it('a song has minutes to be sent in, and nothing else does', async () => {
  vi.useFakeTimers();
  try {
    const never = { fetch: () => new Promise<never>(() => {}) };
    let over = '';
    new Gateway('http://localhost:1', 'k', never).startSong({ lyrics: 'la' }).catch(() => { over += 'song'; });
    new Gateway('http://localhost:1', 'k', never).models().catch(() => { over += 'models'; });
    await vi.advanceTimersByTimeAsync(170_000);
    expect(over).toBe('models');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(over).toBe('modelssong');
  } finally {
    vi.useRealTimers();
  }
});

describe('commands', () => {
  const COMMAND = { id: 'm1', name: 'Movie', match: 'any', rules: [{ test: 'starts', words: 'movie night' }], confirm: false };

  it('are those the gateway lists, less any this app does not understand', async () => {
    const odd = [{ ...COMMAND, match: 'most' }, { ...COMMAND, rules: [{ test: 'rhymes', words: 'x' }] }, { ...COMMAND, rules: 'x' }, { ...COMMAND, name: 5 }, { ...COMMAND, rules: [null] }, null];
    replies['GET /commands'] = json(200, { commands: [COMMAND, ...odd] });
    expect(await new Gateway(url, 'k').commands()).toEqual([COMMAND]);
  });

  it('ask first unless they plainly say not to', async () => {
    replies['GET /commands'] = json(200, { commands: [true, undefined, 0, 'no'].map((confirm) => ({ ...COMMAND, confirm })) });
    expect((await new Gateway(url, 'k').commands()).map((c) => c.confirm)).toEqual([true, true, true, true]);
  });

  it('that are experiments are asked for only when they are on', async () => {
    replies['GET /commands'] = json(200, { commands: [] });
    replies['POST /commands/m1/run'] = json(202, { id: 'j1', state: 'making' });
    const g = new Gateway(url, 'k');
    await g.commands();
    await g.commands(false);
    await g.startCommand('m1', 'x', '', false);
    expect(seen.map((s) => s.headers['x-experiments'])).toEqual([undefined, undefined, undefined]);
    await g.commands(true);
    await g.startCommand('m1', 'x', '', true);
    expect(seen.slice(3).map((s) => s.headers['x-experiments'])).toEqual(['on', 'on']);
  });

  it('that are for a song say so, and always ask', async () => {
    replies['GET /commands'] = json(200, { commands: [{ ...COMMAND, does: 'song' }, { ...COMMAND, does: 'a dance' }] });
    expect(await new Gateway(url, 'k').commands()).toEqual([{ ...COMMAND, does: 'song', confirm: true }, COMMAND]);
  });

  it('are none on a gateway too old to have them; any other trouble is trouble', async () => {
    expect(await new Gateway(url, 'k').commands()).toEqual([]);
    replies['GET /commands'] = json(503, { error: "the home computer can't read its commands" });
    expect((await failure(new Gateway(url, 'k').commands())).status).toBe(503);
  });

  it('are asked for with the words, and what one made is fetched with the key', async () => {
    const g = new Gateway(url, 'a-key');
    replies['POST /commands/m1/run'] = json(202, { id: 'j1', state: 'making' });
    expect((await g.startCommand('m1', 'movie night', 'Pip')).id).toBe('j1');
    expect(JSON.parse(seen[0].body)).toEqual({ text: 'movie night', daemon: 'Pip' });
    replies['GET /jobs/j1/file'] = (res) => { res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '3' }).end('abc'); };
    const { body, length, type } = await g.jobFile('j1');
    expect([await new Response(body).text(), length, type]).toEqual(['abc', 3, 'image/png']);
    expect(seen[1]).toMatchObject({ method: 'GET', body: '', headers: { authorization: 'Bearer a-key' } });
    expect((await failure(g.jobFile('j2'))).status).toBe(404);
  });
});
