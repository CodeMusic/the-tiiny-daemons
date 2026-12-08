import { describe, expect, it } from 'vitest';
import { blocks, spans } from './blocks';

describe('blocks', () => {
  it('are paragraphs and code', () => {
    expect(blocks('One\ntwo\n\n\nThree\n```py\na = 1\n\nb = 2\n```\nFour')).toEqual([
      { code: false, text: 'One\ntwo' }, { code: false, text: 'Three' }, { code: true, text: 'a = 1\n\nb = 2' }, { code: false, text: 'Four' },
    ]);
  });
  it('code still arriving is code; inline ticks are not', () => {
    expect(blocks('```\nx')).toEqual([{ code: true, text: 'x' }]);
    expect(blocks('use ```x``` here')).toEqual([{ code: false, text: 'use ```x``` here' }]);
    expect(blocks('')).toEqual([]);
  });
  it('code in a list keeps its own indent', () => {
    expect(blocks('1. Do:\n   ```\n   a\n   ```\n2. Then')).toEqual([{ code: false, text: '1. Do:' }, { code: true, text: '   a' }, { code: false, text: '2. Then' }]);
  });
});

describe('spans', () => {
  it('are bold between two pairs of stars, and plain otherwise', () => {
    expect(spans('a **b c** d')).toEqual([{ bold: false, text: 'a ' }, { bold: true, text: 'b c' }, { bold: false, text: ' d' }]);
    expect(spans('2 ** 3 ** 4, **still com')).toEqual([{ bold: false, text: '2 ** 3 ** 4, **still com' }]);
  });
});
