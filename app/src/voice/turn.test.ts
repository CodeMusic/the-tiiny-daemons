import { expect, it } from 'vitest';
import { takeTurn, Turn } from './turn';

it('is taken from whatever had it, and lost to whatever takes it next', () => {
  let before = 0;
  let mine = 0;
  takeTurn(() => { before++; });
  const turn = new Turn(() => { mine++; });
  expect(turn.held()).toBe(false);
  turn.take();
  expect([before, mine, turn.held()]).toEqual([1, 0, true]);
  takeTurn(() => {});
  expect([mine, turn.held()]).toEqual([1, false]);
});

it('taken again by what has it, stops nothing: a video paused and played again', () => {
  let mine = 0;
  const turn = new Turn(() => { mine++; });
  turn.take();
  turn.take();
  expect([mine, turn.held()]).toEqual([0, true]);
});
