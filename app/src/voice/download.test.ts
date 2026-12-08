import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model, Npu } from '../net/gateway';
import { FakeTiiny, refusal } from '../tiiny/fakeTiiny';
import { setAwake } from '../tiiny/list';
import { cancelDownload, roomFor, startDownload, watchDownload, type End, type Progress } from './download';

const ID = 'Pretend/Voice';
let tiiny: FakeTiiny;
let heard: Progress[];
let end: End | null;
let failure: unknown;
let stop: AbortController;

beforeEach(() => {
  vi.useFakeTimers();
  tiiny = new FakeTiiny();
  heard = [];
  end = failure = null;
  stop = new AbortController();
});
afterEach(async () => {
  stop.abort();
  await wait(1);
  setAwake(true);
  vi.useRealTimers();
});

const wait = (s: number) => vi.advanceTimersByTimeAsync(s * 1000);
const watch = () => {
  watchDownload(tiiny, ID, (p) => heard.push(p), { signal: stop.signal }).then((e) => { end = e; }, (e) => { failure = e; });
};
const fractions = () => heard.map((p) => p.fraction!);

describe('progress', () => {
  it('never goes backward, though what the Tiiny says does', async () => {
    tiiny.set(ID, 'downloading', 10);
    watch();
    for (const p of [20, 15, 40, 0, 3, 41, 12, 60]) {
      await wait(6);
      tiiny.set(ID, 'downloading', p);
    }
    await wait(10);
    expect(heard.length).toBeGreaterThan(8);
    expect(fractions()).toEqual([...fractions()].sort((a, b) => a - b));
  });

  it('is smoothed over 30 seconds: a jump is not shown at once, is nearly there in 30 s, and is never passed', async () => {
    tiiny.set(ID, 'downloading', 10);
    watch();
    await wait(1);
    expect(fractions()).toEqual([0.1]);
    tiiny.set(ID, 'downloading', 50);
    await wait(4);
    expect(fractions().at(-1)).toBeLessThan(0.3);
    await wait(30);
    expect(fractions().at(-1)).toBeGreaterThan(0.45);
    expect(Math.max(...fractions())).toBeLessThanOrEqual(0.5);
  });

  it('says about how long is left, by how fast it has lately gone', async () => {
    for (let s = 0; s <= 60; s++) {
      tiiny.set(ID, 'downloading', s / 2); // 200 s in all
      if (s === 0) watch();
      await wait(1);
    }
    expect(heard[0].secondsLeft).toBe(null);
    expect(heard.at(-1)!.secondsLeft).toBeGreaterThan(120);
    expect(heard.at(-1)!.secondsLeft).toBeLessThan(160);
    await wait(60); // stuck
    expect(heard.at(-1)!.secondsLeft).toBe(null);
  });

  it('with no number, says only that it is downloading', async () => {
    tiiny.set(ID, 'downloading');
    watch();
    await wait(10);
    expect(heard[0]).toEqual({ fraction: null, secondsLeft: null });
    expect(end).toBe(null);
  });
});

describe('reopened in the middle of a download', () => {
  it("goes on from the Tiiny's own list, and asks for no second download", async () => {
    tiiny.set(ID, 'downloading', 62);
    watch();
    await startDownload(tiiny, ID);
    await wait(20);
    expect(heard[0].fraction).toBe(0.62);
    expect(tiiny.count('download')).toBe(0);
    tiiny.set(ID, 'downloaded', 100);
    await wait(10);
    expect(end).toBe('done');
    expect(tiiny.count('download')).toBe(0);
  });
});

describe('how it ends', () => {
  beforeEach(async () => {
    tiiny.set(ID, 'downloading', 30);
    watch();
    await wait(5);
  });

  it.each([['downloaded', 'done'], ['running', 'done'], ['failed', 'failed']])('%s is %s', async (status, how) => {
    tiiny.set(ID, status, 100);
    await wait(10);
    expect(end).toBe(how);
  });

  it('gone from the list is not done', async () => {
    tiiny.drop(ID);
    await wait(30);
    expect(end).toBe('failed');
  });

  it('missed from the list once is nothing', async () => {
    tiiny.drop(ID);
    await wait(3);
    tiiny.set(ID, 'downloading', 31);
    await wait(30);
    expect(end).toBe(null);
  });

  it('cancelled here is cancelled', async () => {
    tiiny.does.remove = (id) => tiiny.drop(id);
    await cancelDownload(tiiny, ID);
    await wait(10);
    expect(end).toBe('cancelled');
    expect(tiiny.count('remove')).toBe(1);
  });

  it('the Tiiny being away does not end it', async () => {
    tiiny.instead.models = refusal(502);
    await wait(300);
    expect(end).toBe(null);
    delete tiiny.instead.models;
    tiiny.set(ID, 'downloaded', 100);
    await wait(30);
    expect(end).toBe('done');
  });

  it('a phone no longer known stops asking', async () => {
    tiiny.instead.models = refusal(401);
    await wait(30);
    expect(failure).toMatchObject({ status: 401 });
    const asked = tiiny.count('models');
    await wait(300);
    expect(tiiny.count('models')).toBe(asked);
  });
});

describe('watching', () => {
  it('two screens watch one download, and the list is asked for once for both', async () => {
    tiiny.set(ID, 'downloading', 30);
    watch();
    await wait(31);
    const alone = tiiny.count('models');
    const other: Progress[] = [];
    const both = watchDownload(tiiny, ID, (p) => other.push(p));
    expect(other).toEqual([heard.at(-1)]); // at once
    await wait(31);
    expect(tiiny.count('models')).toBeLessThanOrEqual(alone * 2 + 1);
    expect(other.at(-1)).toEqual(heard.at(-1));
    tiiny.set(ID, 'downloaded', 100);
    await wait(10);
    expect([end, await both]).toEqual(['done', 'done']);
  });

  it('stops when nobody looks', async () => {
    tiiny.set(ID, 'downloading', 30);
    watch();
    await wait(10);
    stop.abort();
    await wait(0);
    expect(failure).toMatchObject({ kind: 'stopped' });
    const asked = tiiny.count('models');
    await wait(300);
    expect(tiiny.count('models')).toBe(asked);
  });

  it('an hour away and back, it is where the Tiiny says', async () => {
    tiiny.set(ID, 'downloading', 10);
    watch();
    await wait(5);
    setAwake(false);
    tiiny.set(ID, 'downloading', 80);
    await wait(3600);
    setAwake(true);
    await wait(1);
    expect(fractions().at(-1)).toBeCloseTo(0.8);
  });
});

describe('starting a download', () => {
  it('asks once, however often it is asked', async () => {
    tiiny.does.download = (id) => tiiny.set(id, 'downloading', 0);
    await Promise.all([startDownload(tiiny, ID), startDownload(tiiny, ID)]);
    await startDownload(tiiny, ID);
    expect(tiiny.count('download')).toBe(1);
  });

  it('never for one that is there', async () => {
    tiiny.set(ID, 'downloaded', 100);
    await startDownload(tiiny, ID);
    expect(tiiny.count('download')).toBe(0);
  });

  it('nor when the Tiiny cannot say what it has', async () => {
    tiiny.instead.models = refusal(502);
    await expect(startDownload(tiiny, ID)).rejects.toMatchObject({ status: 502 });
    expect(tiiny.count('download')).toBe(0);
  });

  it('an answer that never came, when it began all the same, is no failure', async () => {
    tiiny.does.download = (id) => tiiny.set(id, 'downloading', 0);
    tiiny.instead.download = refusal(502);
    await startDownload(tiiny, ID);
  });

  it('refused is refused', async () => {
    tiiny.instead.download = refusal(403);
    await expect(startDownload(tiiny, ID)).rejects.toMatchObject({ status: 403 });
  });

  it('one slow to show in the list is waited for, but not for ever', async () => {
    await startDownload(tiiny, ID);
    watch();
    await wait(10);
    expect(end).toBe(null);
    await wait(60);
    expect(end).toBe('failed');
  });

  it('one that failed before can be begun again', async () => {
    tiiny.set(ID, 'failed', 30);
    tiiny.does.download = (id) => tiiny.set(id, 'downloading', 30);
    await startDownload(tiiny, ID);
    watch();
    await wait(5);
    expect(tiiny.count('download')).toBe(1);
    expect(end).toBe(null);
  });
});

describe('cancelling', () => {
  it('never deletes one that has just finished', async () => {
    tiiny.set(ID, 'downloaded', 100);
    expect(await cancelDownload(tiiny, ID)).toBe(false);
    expect(tiiny.count('remove')).toBe(0);
  });

  it('refused, a later failure is not called cancelled', async () => {
    tiiny.set(ID, 'downloading', 30);
    tiiny.instead.remove = refusal(500);
    await expect(cancelDownload(tiiny, ID)).rejects.toMatchObject({ status: 500 });
    watch();
    await wait(5);
    tiiny.drop(ID);
    await wait(30);
    expect(end).toBe('failed');
  });
});

describe('roomFor', () => {
  const npu = (used: number): Npu => ({ devices: [{ mem_used_mb: used * 490.24, mem_total_mb: 49024 }], occupants: [{ activate_model: [{ model_name: 'chat' }] }] });
  const voice: Model = { id: 'voice', status: 'downloaded', npu_usage: 7 };
  const music: Model = { id: 'music', status: 'downloaded', npu_usage: 60 };
  const models: Model[] = [{ id: 'chat', status: 'running', npu_usage: 47 }, { id: 'small', status: 'running', npu_usage: 9 }, voice, music];

  it('says whether it fits', () => {
    expect(roomFor(npu(56), voice, models).fits).toBe(true);
    expect(roomFor(npu(56), music, models).fits).toBe(false);
    expect(roomFor(npu(95), voice, models).fits).toBe(false); // something else has it
    expect(roomFor(npu(0), music, models).fits).toBe(false); // not measured yet, but their shares say
    expect(roomFor({}, voice, models).fits).toBe(true);
  });

  it('never chooses what to unload: all that are loaded, as they come, and nothing said of any', () => {
    const before = JSON.stringify(models);
    const got = roomFor(npu(56), music, models);
    expect(got).toEqual({ fits: false, loaded: [models[0], models[1]] });
    expect(JSON.stringify(models)).toBe(before);
  });

  it('knows what is loaded by the NPU alone', () => {
    expect(roomFor(npu(47), music)).toEqual({ fits: false, loaded: [{ id: 'chat', status: 'running' }] });
  });

  it('one already loaded fits; one that does not say its share may not, unless there is nothing there', () => {
    expect(roomFor(npu(100), models[0], models).fits).toBe(true);
    expect(roomFor(npu(47), { id: 'x' }, models).fits).toBe(false);
    expect(roomFor({ devices: [{ mem_used_mb: 10, mem_total_mb: 49024 }] }, { id: 'x' }).fits).toBe(true);
  });
});
