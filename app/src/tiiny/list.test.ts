import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeTiiny, refusal } from './fakeTiiny';
import { listOf, setAwake } from './list';

let tiiny: FakeTiiny;
beforeEach(() => {
  vi.useFakeTimers();
  tiiny = new FakeTiiny();
});
afterEach(() => {
  setAwake(true);
  vi.useRealTimers();
});

const wait = (s: number) => vi.advanceTimersByTimeAsync(s * 1000);

describe('the list of models', () => {
  it('is asked for while somebody looks, once for however many look, and not after', async () => {
    const list = listOf(tiiny);
    expect(listOf(tiiny)).toBe(list);
    await wait(60);
    expect(tiiny.count('models')).toBe(0);
    const off = [list.look(() => {}), list.look(() => {})];
    await wait(30);
    const asked = tiiny.count('models');
    expect(asked).toBeGreaterThan(1);
    expect(asked).toBeLessThan(5);
    off[0]();
    await wait(30);
    expect(tiiny.count('models')).toBeGreaterThan(asked);
    off[1]();
    const then = tiiny.count('models');
    await wait(600);
    expect(tiiny.count('models')).toBe(then);
  });

  it('is asked for more often while something is on its way', async () => {
    tiiny.set('a', 'downloading', 5);
    const off = listOf(tiiny).look(() => {});
    await wait(30);
    expect(tiiny.count('models')).toBeGreaterThan(8);
    off();
  });

  it('is not asked for while the app is away, and is at once on coming back', async () => {
    const off = listOf(tiiny).look(() => {});
    await wait(1);
    setAwake(false);
    const asked = tiiny.count('models');
    await wait(3600);
    expect(tiiny.count('models')).toBe(asked);
    setAwake(true);
    await wait(0);
    expect(tiiny.count('models')).toBe(asked + 1);
    off();
  });

  it('the Tiiny gone, what was last known stays, and is known to be old', async () => {
    const list = listOf(tiiny);
    tiiny.set('a', 'running');
    const off = list.look(() => {});
    await wait(1);
    const at = list.now().at;
    tiiny.instead.models = refusal(502);
    await wait(30);
    expect(list.now()).toMatchObject({ models: [{ id: 'a' }], at, wrong: { status: 502 } });
    delete tiiny.instead.models;
    await wait(30);
    expect(list.now().wrong).toBe(null);
    off();
  });

  it('asked for fresh, it is asked after that, not before', async () => {
    const list = listOf(tiiny);
    tiiny.models = async () => {
      const rows = tiiny.rows;
      await new Promise((ok) => setTimeout(ok, 1000));
      return rows;
    };
    const off = list.look(() => {});
    await wait(0.5);
    tiiny.set('a', 'running');
    const got = list.fresh();
    await wait(3);
    expect(await got).toEqual([{ id: 'a', status: 'running' }]);
    off();
  });

  it('asked for fresh and not had, it says why', async () => {
    tiiny.instead.models = refusal(0);
    await expect(listOf(tiiny).fresh()).rejects.toMatchObject({ status: 0 });
  });
});
