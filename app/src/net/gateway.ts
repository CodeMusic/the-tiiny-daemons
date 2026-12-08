// Everything the app asks of the gateway at home (gateway/tiinygate/routes.py is the whole list).
// On the phone, the global fetch is Expo's own, which hands over a body as it arrives. A key is only ever a request header.
import type { Rule, When } from '../commands/match';

export type PhoneKind = 'owner' | 'chat';
export type Allow = 'tiiny' | 'home' | 'world';
export type Task = 'think' | 'quick';

export type Status = { tiiny: boolean, kind: PhoneKind, minds: Mind[] };
export type Mind = { name: string, ok: boolean, leavesHome: boolean, think: boolean, speak: boolean, music: boolean,
  /** Sings a verse, and makes no music: a gateway too old to say has none. */
  sings?: boolean };

// The Tiiny's own rows, passed on as they are: only what every row was seen to have is promised (docs/tiiny-api.md).
export type Model = {
  id: string, display_name?: string, type?: string, params?: string, size?: number, status?: string, progress?: number, npu_usage?: number,
  thinking?: { supported?: boolean, toggleable?: boolean, enabled_by_default?: boolean },
};
export type StoreModel = {
  model_id: string, name?: string, type?: string, params?: string, status?: string, progress?: number, npu_usage?: number,
  tags?: { tag_name?: string, size?: number, status?: string, progress?: number }[],
};
export type Npu = {
  devices?: { mem_used_mb?: number, mem_total_mb?: number, util_percent?: number }[],
  occupants?: { app_id?: string, activate_model?: { model_name?: string, active_request_count?: number }[] }[],
  npu?: { status?: string, status_message?: string },
};
export type Agent = { id: string, name?: string, status?: string };
export type Connector = { name: string, connected: boolean };

export type ChatMessage = { role: 'system' | 'user' | 'assistant', content: string };
export type ChatRequest = { messages: ChatMessage[], model?: string, thinking_enabled?: boolean, max_tokens?: number, temperature?: number };
export type SpeechRequest = { input: string, model?: string, voice?: string, response_format?: string, instructions?: string };
/** `melody_b64` is gone through `melody_times`. `request` is this phone's own name for it: asked for again under it, or `job('asked-' + request)`, is the same job. */
export type SongRequest = { lyrics: string, title?: string, style?: string, seconds?: number, melody_b64?: string, melody_times?: number, sing?: object, model?: string, request?: string };
export type Job = {
  id: string, kind: string, state: 'queued' | 'making' | 'done' | 'failed', progress: number | null,
  by: string | null, text: string | null, mime: string | null, error: string | null,
};
/** A command of the owner's, made on the home computer. What it does is known only there. */
export type HomeCommand = When & { id: string, name: string, confirm: boolean,
  /** The phone does this one: the daemon's song. */
  does?: 'song' };

/** How one thing is asked: how far it may go, how hard it is, and how to stop it. */
export type Ask = { allow?: Allow, task?: Task, signal?: AbortSignal };
/** An answer still arriving. `mind` is who gives it ("tiiny", or a home mind's name); `type` is its content type; `length` is how many bytes, if that is said. */
export type Arriving = { mind: string | null, type: string, length: number | null, body: ReadableStream<Uint8Array> };

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Options = { fetch?: Fetch, timeoutMs?: number, onRevoked?: () => void };

const QUICK_MS = 12_000;
const TIINY_MS = 40_000; // the gateway itself waits 30 s for the Tiiny
const SONG_MS = 180_000; // half a megabyte or so, sent on a slow line

/** The gateway refused, or (status 0) could not be reached. Its message is the gateway's, or ours; never a key. */
export class GatewayError extends Error {
  override name = 'GatewayError';
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type ConnectKind = 'not-found' | 'not-gateway' | 'bad-code' | 'tiiny-away';

// DRAFT, all of them.
const SAID: Record<ConnectKind, string> = {
  'not-found': "That address wasn't found. Check it for typing mistakes, and check that your home computer is on.",
  'not-gateway': "Something answered at that address, but it isn't your gateway. Check the address, and that the gateway is running on your home computer.",
  'bad-code': 'That code is wrong or too old. Make a new one on your home computer, and type it here within ten minutes.',
  'tiiny-away': "Your phone is paired, but the gateway can't reach your Tiiny. Check that the Tiiny is on, and on the same network as your home computer.",
};
const TOO_MANY = 'Too many wrong codes. Wait ten minutes, then make a new one on your home computer.';
const CANNOT_PAIR = "Your gateway can't pair a phone right now. Look at its window on your home computer, then try again.";

/** Which step of connecting failed; its message says what to do. */
export class ConnectError extends Error {
  override name = 'ConnectError';
  constructor(readonly kind: ConnectKind, message = SAID[kind]) {
    super(message);
  }
}

/** The code as the gateway reads it: any case, with spaces and hyphens (and the dashes a keyboard makes of them). */
export const cleanCode = (typed: string): string => typed.replace(/[\s\-‐-―−]+/g, '').toUpperCase();

/** Trade a pairing code for this phone's key. The code is sent only once a gateway is known to be there. */
export async function pair(url: string, typedCode: string, name: string, options: Options = {}): Promise<{ key: string, kind: PhoneKind }> {
  const code = cleanCode(typedCode);
  if (!code) throw new ConnectError('bad-code');

  const health = await call(options, url + '/health', {}, QUICK_MS).catch(() => { throw new ConnectError('not-found'); });
  if (!isGateway(health)) throw new ConnectError('not-gateway');

  const got = await call(options, url + '/pair', post({ code, name }), QUICK_MS).catch(() => { throw new ConnectError('not-found'); });
  if (got.status === 403) throw new ConnectError('bad-code');
  if (got.status === 429) throw new ConnectError('bad-code', TOO_MANY);
  if (got.status >= 500) throw new ConnectError('not-gateway', CANNOT_PAIR);
  const { key, kind } = object(got.json) ?? {};
  if (got.status !== 200 || typeof key !== 'string' || !key || (kind !== 'owner' && kind !== 'chat')) throw new ConnectError('not-gateway');
  return { key, kind };
}

/** The models on the Tiiny, for a phone just paired; a ConnectError if the Tiiny (or now the gateway) is away. */
export async function findModels(gateway: Gateway): Promise<Model[]> {
  try {
    if ((await gateway.status()).tiiny) return await gateway.models();
  } catch (e) {
    if (e instanceof GatewayError && e.status === 0) throw new ConnectError('not-found');
  }
  throw new ConnectError('tiiny-away');
}

export class Gateway {
  readonly #key: string;
  readonly #options: Options;

  constructor(readonly url: string, key: string, options: Options = {}) {
    this.#key = key;
    this.#options = options;
  }

  /** Nothing, if a gateway answers at all within this time; otherwise it could not be reached. Sends no key. */
  async found(ms: number): Promise<void> {
    const got = await call(this.#options, this.url + '/health', {}, ms).catch(unreachable);
    if (!isGateway(got)) unreachable();
  }

  async status(): Promise<Status> {
    return need<Status>(object(await this.#json('/status', {}, QUICK_MS)));
  }

  async models(): Promise<Model[]> {
    return rows<Model>(object(await this.#json('/tiiny/models'))?.data, 'id');
  }

  async store(): Promise<StoreModel[]> {
    return rows<StoreModel>(await this.#json('/tiiny/store'), 'model_id');
  }

  async npu(): Promise<Npu> {
    return need<Npu>(object(await this.#json('/tiiny/npu')));
  }

  async agents(): Promise<Agent[]> {
    return rows<Agent>(await this.#json('/tiiny/agents'), 'id');
  }

  async connectors(): Promise<Connector[]> {
    return rows<Connector>(object(await this.#json('/tiiny/connectors'))?.connectors, 'name');
  }

  async download(id: string): Promise<void> {
    await this.#json(modelPath(id) + '/download', { method: 'POST' });
  }

  async load(id: string): Promise<void> {
    await this.#json(modelPath(id) + '/start', { method: 'POST' });
  }

  async unload(id: string): Promise<void> {
    await this.#json(modelPath(id) + '/stop', { method: 'POST' });
  }

  /** Deletes a model from the Tiiny, or cancels its download. */
  async remove(id: string): Promise<void> {
    await this.#json(modelPath(id), { method: 'DELETE' });
  }

  /** A chat, always streamed: `body` is server-sent events, for sse.ts. It may be a long while beginning; `signal` stops it. */
  async chat(request: ChatRequest, ask: Ask = {}): Promise<Arriving> {
    return this.#arriving('/v1/chat/completions', post({ ...request, stream: true }), ask);
  }

  async speech(request: SpeechRequest, ask: Ask = {}): Promise<Arriving> {
    return this.#arriving('/v1/audio/speech', post(request), ask);
  }

  async startSong(request: SongRequest, ask: Ask = {}): Promise<Job> {
    const init = post(request);
    return need<Job>(object(await this.#json('/jobs/song', { ...init, headers: { ...init.headers, ...asking(ask) } }, SONG_MS)));
  }

  /** The commands this phone may use, in the owner's order; with `experiments`, those too. A gateway too old to have any has none. */
  async commands(experiments = false): Promise<HomeCommand[]> {
    try {
      return rows<HomeCommand>(object(await this.#json('/commands', { headers: trying(experiments) }, QUICK_MS))?.commands, 'id').filter(isCommand).map(
        ({ id, name, match, rules, confirm, does }) => (does === 'song' ? { id, name, match, rules, confirm: true, does } : { id, name, match, rules, confirm: confirm !== false }),
      );
    } catch (e) {
      if (e instanceof GatewayError && e.status === 404) return [];
      throw e;
    }
  }

  /** `text` is what a person typed, whole: the gateway checks for itself that it fits. */
  async startCommand(id: string, text: string, daemon: string, experiments = false): Promise<Job> {
    const init = post({ text, daemon });
    return need<Job>(object(await this.#json(`/commands/${encodeURIComponent(id)}/run`, { ...init, headers: { ...init.headers, ...trying(experiments) } }, QUICK_MS)));
  }

  async job(id: string): Promise<Job> {
    return need<Job>(object(await this.#json('/jobs/' + encodeURIComponent(id), {}, QUICK_MS)));
  }

  /** What a finished job made. */
  async jobFile(id: string, signal?: AbortSignal): Promise<Arriving> {
    return this.#arriving(`/jobs/${encodeURIComponent(id)}/file`, {}, { signal });
  }

  #with(init: Init): Init {
    return { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + this.#key } };
  }

  async #json(path: string, init: Init = {}, ms = TIINY_MS): Promise<unknown> {
    const got = await call(this.#options, this.url + path, this.#with(init), ms).catch(unreachable);
    if (got.status < 200 || got.status >= 300) throw this.#refused(got.status, got.json);
    if (got.json === undefined) unreadable();
    return got.json;
  }

  async #arriving(path: string, init: Init, ask: Ask): Promise<Arriving> {
    const sent = this.#with({ ...init, headers: { ...init.headers, ...asking(ask) } });
    const res = await doFetch(this.#options)(this.url + path, { ...sent, ...ALWAYS, signal: ask.signal }).catch(unreachable);
    if (res.status !== 200) {
      const text = await within(QUICK_MS, () => res.text()).catch(() => '');
      throw this.#refused(res.status, parsed(text));
    }
    if (!res.body) unreadable();
    const length = Number(res.headers.get('Content-Length') || NaN);
    return { mind: res.headers.get('X-Mind'), type: res.headers.get('Content-Type') ?? '', length: Number.isFinite(length) ? length : null, body: res.body };
  }

  #refused(status: number, reply: unknown): GatewayError {
    const said = object(reply)?.error;
    // Only the gateway's own words mean the key is unknown: a Wi-Fi's sign-in page says 401 too, and must not unpair anyone.
    if (status === 401 && said === 'no valid key') this.#options.onRevoked?.();
    return new GatewayError(status, typeof said === 'string' ? said : `the gateway answered ${status}`);
  }
}

// ---- asking ----
type Init = { method?: string, headers?: Record<string, string>, body?: string };

// A gateway never redirects, so nothing (a key, a code, what was said) is ever carried on to another address.
const ALWAYS = { redirect: 'manual', credentials: 'omit' } as const;

const doFetch = (o: Options): Fetch => o.fetch ?? ((url, init) => fetch(url, init));

const post = (body: object) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const asking = ({ allow, task }: Ask): Record<string, string> => ({
  ...(allow ? { 'X-Allow': allow } : {}),
  ...(task ? { 'X-Task': task } : {}),
});

const trying = (experiments: boolean): Record<string, string> => (experiments ? { 'X-Experiments': 'on' } : {});

const modelPath = (id: string) => '/tiiny/models/' + id.split('/').map(encodeURIComponent).join('/');

async function call(options: Options, url: string, init: Init, ms: number): Promise<{ status: number, json: unknown }> {
  return within(options.timeoutMs ?? ms, async (signal) => {
    const res = await doFetch(options)(url, { ...init, ...ALWAYS, signal });
    return { status: res.status, json: parsed(await res.text()) };
  });
}

/** The time is kept here as well as by the signal: Expo's text() never settles if the connection breaks part way through. */
async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      fail(new Error('too slow'));
      stop.abort();
    }, ms);
  });
  try {
    return await Promise.race([work(stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

// ---- reading ----
const isGateway = ({ status, json }: { status: number, json: unknown }) => status === 200 && object(json)?.gateway === 'tiiny-daemons';

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function object(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function rows<T>(v: unknown, id: string): T[] {
  if (!Array.isArray(v)) unreadable();
  return v.filter((r) => typeof object(r)?.[id] === 'string');
}

const TESTS: Rule['test'][] = ['starts', 'contains', 'ends', 'is'];

/** Whether it is one this app understands: a newer gateway may have other kinds, which then never fit. */
const isCommand = ({ name, match, rules }: Partial<HomeCommand>): boolean =>
  typeof name === 'string' && (match === 'any' || match === 'all') && Array.isArray(rules)
  && rules.every((r) => typeof object(r)?.words === 'string' && TESTS.includes(r.test));

function need<T>(v: object | null): T {
  return (v ?? unreadable()) as T;
}

// Neither keeps what went wrong underneath: that text is not ours, and could hold anything.
function unreachable(): never {
  throw new GatewayError(0, 'the gateway could not be reached');
}

function unreadable(): never {
  throw new GatewayError(502, 'the gateway gave an answer that could not be read');
}
