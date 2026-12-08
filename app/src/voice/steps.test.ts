import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model, Npu, StoreModel } from '../net/gateway';
import { defaultSettings, type Settings } from '../store/settings';
import { FakeTiiny, refusal } from '../tiiny/fakeTiiny';
import { voiceState, VOICE_MODEL } from './state';
import { MUSIC_MODEL, MUSIC_STEPS } from '../song/ready';
import { Steps, stepsOf } from './steps';

const VOICE = { type: 'Text-to-Speech', npu_usage: 7 };
const row = (status: string, id = VOICE_MODEL): Model => ({ id, status, ...VOICE });
const using = (voice = '', kind: Settings['kind'] = 'owner'): Settings => ({ ...defaultSettings(), kind, models: { large: '', quick: '', voice, music: '' } });

describe('voiceState', () => {
  it('is missing, unloaded or ready', () => {
    const state = (...statuses: string[]) => voiceState(statuses.map((s) => row(s)), using());
    expect([state(), state('downloading'), state('failed'), state('not_downloaded')]).toEqual(Array(4).fill('missing'));
    expect([state('downloaded'), state('loading'), state('unloading')]).toEqual(Array(3).fill('unloaded'));
    expect(state('running')).toBe('ready');
  });
  it('another voice is not a voice-design one, unless it was chosen', () => {
    const models = [row('running', 'x/Kokoro')];
    expect([voiceState(models, using()), voiceState(models, using('x/Kokoro'))]).toEqual(['missing', 'ready']);
    expect(voiceState([row('downloaded', 'x/Kokoro'), row('running')], using('x/Kokoro'))).toBe('unloaded');
    expect(voiceState([row('running')], using('x/Gone'))).toBe('ready');
  });
});

class Home extends FakeTiiny {
  full: Npu = { devices: [{ mem_used_mb: 47, mem_total_mb: 100 }] };
  npu = async () => { this.asked.push('npu'); return this.full; };
  store = async (): Promise<StoreModel[]> => { this.asked.push('store'); return [{ model_id: VOICE_MODEL, tags: [{ size: 3.6e9 }] }]; };
  /** What was asked that changes something. */
  get did() { return this.asked.filter((a) => /^(download|load|unload|remove) /.test(a)); }
}

let home: Home;
let kept: Map<string, string>;
let steps: Steps;
let shown: string[]; // what a person was asked or told
let yes: boolean;
const keep = { get: (n: string) => kept.get(n) ?? null, set: (n: string, v: string) => { kept.set(n, v); } };
const ask = {
  download: async (size: number | null) => { shown.push(`download ${size}`); return yes; },
  load: async () => { shown.push('load'); return yes; },
  owner: () => { shown.push('owner'); },
};
const wait = (s: number) => vi.advanceTimersByTimeAsync(s * 1000);
const press = (settings = using()) => steps.press(settings, ask);

beforeEach(() => {
  vi.useFakeTimers();
  home = new Home();
  home.set('chat', 'running', 100, { npu_usage: 47 });
  home.does.download = (id) => home.set(id, 'downloading', 10, VOICE);
  home.does.load = (id) => home.set(id, 'running', 100, VOICE);
  kept = new Map();
  steps = new Steps(home, keep);
  shown = [];
  yes = true;
});
afterEach(() => vi.useRealTimers());

describe('1: no voice on the Tiiny', () => {
  it('asks, with the size; a yes downloads it, shows how far it is, and speaks nothing yet', async () => {
    expect(await press()).toBe(null);
    expect(shown).toEqual([`download ${3.6e9}`]);
    await wait(1);
    expect(home.did).toEqual([`download ${VOICE_MODEL}`]);
    expect(steps.now()).toMatchObject({ is: 'coming', progress: { fraction: 0.1 } });
  });
  it('Not now changes nothing', async () => {
    yes = false;
    expect(await press()).toBe(null);
    expect([home.did, steps.now(), kept.size]).toEqual([[], null, 0]);
    await press();
    expect(shown.length).toBe(2); // asked again, when pressed again
  });
  it('a chat-only phone is told to ask the owner, and is offered nothing', async () => {
    home.drop('chat');
    for (const status of ['', 'downloaded']) {
      if (status) home.set(VOICE_MODEL, status, 100, VOICE);
      expect(await press(using('', 'chat'))).toBe(null);
    }
    expect([shown, home.did]).toEqual([['owner', 'owner'], []]);
  });
  it('pressed again as it comes, there is no second download, and nothing asked', async () => {
    await press();
    await wait(1);
    await press();
    expect([shown.length, home.did.length]).toEqual([1, 1]);
  });
  it('downloaded, it is not loaded by itself', async () => {
    await press();
    await wait(4);
    home.set(VOICE_MODEL, 'downloaded', 100, VOICE);
    await wait(8);
    expect(steps.now()).toEqual({ is: 'here' });
    await wait(200);
    expect(home.did).toEqual([`download ${VOICE_MODEL}`]);
  });
  it('a download that fails, or cannot begin, is said', async () => {
    await press();
    await wait(4);
    home.drop(VOICE_MODEL);
    await wait(20);
    expect(steps.now()).toMatchObject({ is: 'wrong' });
    home.does = {};
    home.instead.download = refusal(503);
    await press();
    await wait(1);
    expect(steps.now()).toMatchObject({ is: 'wrong', why: expect.stringMatching(/room/) });
  });
  it('one found coming, when the app is opened again, is shown', async () => {
    home.set(VOICE_MODEL, 'downloading', 40, VOICE);
    steps.look(home.rows, using());
    await wait(1);
    expect(steps.now()).toMatchObject({ is: 'coming', progress: { fraction: 0.4 } });
    expect(home.did).toEqual([]);
  });
});

describe('2: downloaded, not loaded', () => {
  beforeEach(() => home.set(VOICE_MODEL, 'downloaded', 100, VOICE));

  it('asks; a yes loads it, and then says to try it', async () => {
    home.does.load = (id) => home.set(id, 'loading', 100, VOICE);
    expect(await press()).toBe(null);
    await wait(1);
    expect([shown, steps.now()]).toEqual([['load'], { is: 'loading' }]);
    home.set(VOICE_MODEL, 'running', 100, VOICE);
    await wait(5);
    expect(steps.now()).toEqual({ is: 'try' });
    expect(home.did).toEqual([`load ${VOICE_MODEL}`]);
  });
  it('Not now changes nothing', async () => {
    yes = false;
    expect(await press()).toBe(null);
    await wait(5);
    expect([home.did, steps.now()]).toEqual([[], null]);
  });
  it('if it may not fit, that is said, and nothing is loaded or unloaded', async () => {
    home.full = { devices: [{ mem_used_mb: 95, mem_total_mb: 100 }] };
    await press();
    await wait(1);
    expect([steps.now(), shown, home.did]).toEqual([{ is: 'room', id: VOICE_MODEL }, [], []]);
    steps.dismiss();
    await wait(60);
    expect([steps.now(), home.did]).toEqual([null, []]);
  });
  it('a start that outlasts the gateway is watched for, not called a failure', async () => {
    home.instead.load = refusal(504);
    home.does.load = (id) => home.set(id, 'loading', 100, VOICE);
    await press();
    await wait(3);
    home.instead.models = refusal(502); // the Tiiny is too busy to say
    await wait(40);
    expect(steps.now()).toEqual({ is: 'loading' });
    delete home.instead.models;
    home.set(VOICE_MODEL, 'running', 100, VOICE);
    await wait(15);
    expect(steps.now()).toEqual({ is: 'try' });
    expect(home.did.length).toBe(1);
  });
  it('a start that is refused is said to have been', async () => {
    home.instead.load = refusal(503);
    home.does = {};
    await press();
    await wait(1);
    expect(steps.now()).toMatchObject({ is: 'wrong', why: expect.stringMatching(/room/) });
  });
  it('one already loading is only waited for', async () => {
    home.set(VOICE_MODEL, 'loading', 100, VOICE);
    await press();
    expect(steps.now()).toEqual({ is: 'loading' });
    home.set(VOICE_MODEL, 'running', 100, VOICE);
    await wait(5);
    expect([steps.now(), shown, home.did]).toEqual([{ is: 'try' }, [], []]);
  });
  it('Load, on the notice, is the yes', async () => {
    await steps.load(using());
    await wait(5);
    expect([shown, home.did]).toEqual([[], [`load ${VOICE_MODEL}`]]);
  });
});

describe('3 and 4: ready', () => {
  beforeEach(() => home.set(VOICE_MODEL, 'running', 100, VOICE));

  it('"try it" appears once, ever', async () => {
    steps.look(home.rows, using());
    expect(steps.now()).toEqual({ is: 'try' });
    steps.shown();
    steps.look([...home.rows], using());
    expect(steps.now()).toEqual({ is: 'try' }); // until it is tried, or dismissed
    steps.dismiss();
    steps.look([...home.rows], using());
    expect(steps.now()).toBe(null);
    const again = new Steps(home, keep);
    again.look(home.rows, using());
    expect(again.now()).toBe(null);
  });
  it('speaks, with that model, and having been tried needs no telling', async () => {
    steps.look(home.rows, using());
    expect(await press()).toBe(VOICE_MODEL);
    expect(steps.now()).toBe(null);
    steps.look([...home.rows], using());
    expect([steps.now(), shown]).toEqual([null, []]);
  });
  it('a chat-only phone speaks too, with the model chosen', async () => {
    home.set('x/Kokoro', 'running', 100, VOICE);
    expect(await press(using('x/Kokoro', 'chat'))).toBe('x/Kokoro');
  });
  it('when it cannot be told, it is tried', async () => {
    home.instead.models = refusal(0);
    expect(await press()).toBe(VOICE_MODEL);
    expect(await press(using('x/Kokoro'))).toBe('x/Kokoro');
  });
  it('loaded elsewhere meanwhile, the notice goes', async () => {
    home.set(VOICE_MODEL, 'downloading', 99, VOICE);
    steps.look(home.rows, using());
    await wait(1);
    home.set(VOICE_MODEL, 'downloaded', 100, VOICE);
    await wait(8);
    home.set(VOICE_MODEL, 'running', 100, VOICE);
    steps.look(home.rows, using());
    expect(steps.now()).toEqual({ is: 'try' });
  });
});

describe('the same, for the model that makes songs', () => {
  const size = (npu_usage: number) => ({ type: 'Music Generation', npu_usage });
  const song = () => new Steps(home, keep, MUSIC_STEPS);

  it('downloads it only when asked to', async () => {
    home.store = async () => [{ model_id: MUSIC_MODEL, tags: [{ size: 11.2e9 }] }];
    yes = false;
    expect(await song().press(using(), ask)).toBe(null);
    expect([shown, home.did]).toEqual([[`download ${11.2e9}`], []]);
    yes = true;
    await song().press(using(), ask);
    await wait(1);
    expect(home.did).toEqual([`download ${MUSIC_MODEL}`]);
  });
  it('loads it only when asked to, and unloads nothing', async () => {
    home.set(MUSIC_MODEL, 'downloaded', 100, size(40));
    expect(await song().press(using(), ask)).toBe(null);
    await wait(1);
    expect([shown, home.did]).toEqual([['load'], [`load ${MUSIC_MODEL}`]]);
  });
  it('that may not fit is the person\'s to make room for', async () => {
    home.set(MUSIC_MODEL, 'downloaded', 100, size(60));
    const steps = song();
    await steps.press(using(), ask);
    expect([steps.now(), home.did]).toEqual([{ is: 'room', id: MUSIC_MODEL }, []]);
  });
  it('is only the owner\'s to', async () => {
    expect(await song().press(using('', 'chat'), ask)).toBe(null);
    expect([shown, home.did]).toEqual([['owner'], []]);
  });
  it('loaded, is ready, whatever voice there is', async () => {
    home.set(MUSIC_MODEL, 'running', 100, size(40));
    expect(await song().press(using('x/Voice'), ask)).toBe(MUSIC_MODEL);
    expect(kept.get('voice-tried')).toBeUndefined();
  });
  it('is apart from the voice', () => {
    expect(stepsOf(home, keep, MUSIC_STEPS)).not.toBe(stepsOf(home, keep));
    expect(stepsOf(home, keep, MUSIC_STEPS)).toBe(stepsOf(home, keep, MUSIC_STEPS));
  });
  it('is the one chosen in Settings, if the Tiiny has it', async () => {
    home.set('x/Music', 'downloaded', 100, size(20));
    const mine = { ...using(), models: { ...using().models, music: 'x/Music' } };
    await song().press(mine, ask);
    await wait(1);
    expect(home.did).toEqual(['load x/Music']);
  });
});
