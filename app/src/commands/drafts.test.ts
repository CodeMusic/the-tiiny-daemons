import { expect, it } from 'vitest';
import type { Typed } from './run';
import { Drafts } from './drafts';

const sent = (words: string) => words as Typed;

it('keeps what is typed in each place, apart', () => {
  const drafts = new Drafts();
  drafts.set('daemon 1', 'Hello, fir');
  drafts.set('chat 7', 'What is');
  expect([drafts.get('daemon 1'), drafts.get('chat 7'), drafts.get('daemon 2')]).toEqual(['Hello, fir', 'What is', '']);
});

it('what is sent goes, and what was typed after it stays', () => {
  const drafts = new Drafts();
  drafts.set('a', ' Hello ');
  drafts.sent('a', sent('Hello'), 'a');
  expect(drafts.get('a')).toBe('');
  drafts.set('a', 'Hello and more');
  drafts.sent('a', sent('Hello'), 'a');
  expect(drafts.get('a')).toBe('and more');
});

it('a new conversation becomes one with a place of its own, and what was typed after goes with it', () => {
  const drafts = new Drafts();
  drafts.set('chat new', 'Hello and more');
  drafts.sent('chat new', sent('Hello'), 'chat 8');
  expect([drafts.get('chat new'), drafts.get('chat 8')]).toEqual(['', 'and more']);
  drafts.set('chat new', 'Hi');
  drafts.sent('chat new', sent('Hi'), 'chat 8'); // nothing is over, so nothing there is touched
  expect(drafts.get('chat 8')).toBe('and more');
});

it('tells whoever shows it', () => {
  const drafts = new Drafts();
  let told = 0;
  const stop = drafts.subscribe(() => { told++; });
  drafts.set('a', 'x');
  drafts.sent('a', sent('x'), 'a');
  stop();
  drafts.set('a', 'y');
  expect(told).toBe(2);
});
