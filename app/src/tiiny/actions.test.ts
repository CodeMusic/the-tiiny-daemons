import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayError } from '../net/gateway';
import { answering, loadModel, NotDone, removeModel, unloadModel, whyNot } from './actions';
import { FakeTiiny, refusal } from './fakeTiiny';

let tiiny: FakeTiiny;
beforeEach(() => {
  vi.useFakeTimers();
  tiiny = new FakeTiiny();
});
afterEach(() => vi.useRealTimers());

const wait = (s: number) => vi.advanceTimersByTimeAsync(s * 1000);
const outcome = (p: Promise<void>) => {
  const o: { now: unknown } = { now: 'waiting' };
  p.then(() => { o.now = 'done'; }, (e) => { o.now = e; });
  return o;
};

describe('loading', () => {
  it('is done when the Tiiny says it is loaded', async () => {
    tiiny.set('a', 'downloaded', 100);
    tiiny.does.load = (id) => tiiny.set(id, 'loading', 100);
    const o = outcome(loadModel(tiiny, 'a'));
    await wait(20);
    expect(o.now).toBe('waiting');
    tiiny.set('a', 'running', 100);
    await wait(5);
    expect(o.now).toBe('done');
    expect(tiiny.asked.filter((a) => a !== 'models')).toEqual(['load a']); // and nothing was unloaded for it
  });

  it('an answer that never came is not a failure, if it loads', async () => {
    tiiny.set('a', 'downloaded', 100);
    tiiny.instead.load = refusal(502);
    const o = outcome(loadModel(tiiny, 'a'));
    await wait(10);
    tiiny.set('a', 'running', 100);
    await wait(5);
    expect(o.now).toBe('done');
  });

  it('but is, if the Tiiny is gone', async () => {
    tiiny.instead.load = tiiny.instead.models = refusal(502);
    const o = outcome(loadModel(tiiny, 'a'));
    await wait(10);
    expect(o.now).toMatchObject({ status: 502 });
  });

  it('refused, it is refused at once', async () => {
    tiiny.instead.load = refusal(503);
    const o = outcome(loadModel(tiiny, 'a'));
    await wait(0);
    expect(o.now).toMatchObject({ status: 503 });
  });

  it('is not waited for for ever', async () => {
    tiiny.set('a', 'downloaded', 100);
    const o = outcome(loadModel(tiiny, 'a'));
    await wait(200);
    expect(o.now).toBeInstanceOf(NotDone);
    const asked = tiiny.count('models');
    await wait(200);
    expect(tiiny.count('models')).toBe(asked);
  });
});

describe('unloading and deleting', () => {
  it('unloaded is when the Tiiny says so', async () => {
    tiiny.set('a', 'running', 100);
    const o = outcome(unloadModel(tiiny, 'a'));
    await wait(5);
    expect(o.now).toBe('waiting');
    tiiny.set('a', 'downloaded', 100);
    await wait(5);
    expect(o.now).toBe('done');
  });

  it('deletes one that is only on the Tiiny', async () => {
    tiiny.set('a', 'downloaded', 100);
    await removeModel(tiiny, 'a');
    expect(tiiny.count('remove')).toBe(1);
  });

  it.each(['running', 'loading', 'downloading'])('never one that is %s, though the screen thought otherwise', async (status) => {
    tiiny.set('a', status, 100);
    await expect(removeModel(tiiny, 'a')).rejects.toBeInstanceOf(NotDone);
    expect(tiiny.count('remove')).toBe(0);
  });

  it('knows which models are answering now', () => {
    const npu = { occupants: [{ activate_model: [{ model_name: 'a', active_request_count: 2 }, { model_name: 'b', active_request_count: 0 }] }] };
    expect([answering(npu, 'a'), answering(npu, 'b'), answering(npu, 'c'), answering({}, 'a')]).toEqual([true, false, false, false]);
  });
});

it('what went wrong is a plain sentence', () => {
  const said = [0, 403, 404, 500, 502, 503].map((s) => whyNot(new GatewayError(s, 'owner phones only')));
  expect(said[1]).toMatch(/only chat/);
  for (const s of said) expect(s).toMatch(/^[A-Z].*\.$/);
  expect(new Set(said).size).toBe(6);
  expect(whyNot(new NotDone('So.'))).toBe('So.');
  expect(whyNot(new TypeError('undefined is not a function'))).not.toMatch(/undefined/);
});
