import { expect, it } from 'vitest';
import { Making } from './making';

it('whoever looks is told that one is being made, and of its end, though they began to look meanwhile', async () => {
  const making = new Making();
  let end = () => {};
  const all = making.make(7, () => new Promise<void>((ok) => { end = ok; }));
  const seen: boolean[] = [];
  making.subscribe(() => seen.push(making.busy(7)));
  expect([making.busy(7), making.busy(8), making.ended(7)]).toEqual([true, false, 0]);
  end();
  await all;
  expect([seen, making.busy(7), making.ended(7)]).toEqual([[false], false, 1]);
});
it('makes one at a time for each, and ends if it fails', async () => {
  const making = new Making();
  let runs = 0;
  const work = async () => { runs++; throw new Error('x'); };
  const first = making.make(7, work);
  await making.make(7, work);
  await expect(first).rejects.toThrow('x');
  expect([runs, making.busy(7), making.ended(7)]).toEqual([1, false, 1]);
});
