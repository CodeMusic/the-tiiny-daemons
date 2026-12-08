import { expect, it } from 'vitest';
import { saidBy } from './who';

it('says whose words they are, then the words, and nothing that is only there to be seen', () => {
  expect(saidBy('PERMAFROST', 'The **snow** keeps\nits own count.')).toBe('PERMAFROST: The snow keeps\nits own count.');
});

it('gives VoiceOver nothing but through sayable()', () => {
  expect(saidBy('You', 'Do you play DAEMONS?')).not.toMatch(/daemon/i);
});
