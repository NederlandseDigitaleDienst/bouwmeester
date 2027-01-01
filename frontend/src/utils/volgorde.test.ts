import { describe, expect, it } from 'vitest';
import { verplaatst } from './volgorde';

describe('verplaatst', () => {
  it('wisselt met de buur en laat de oude lijst heel', () => {
    const lijst = ['a', 'b', 'c'];
    expect(verplaatst(lijst, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(verplaatst(lijst, 1, 1)).toEqual(['a', 'c', 'b']);
    expect(lijst).toEqual(['a', 'b', 'c']);
  });

  it('doet niets aan de randen', () => {
    const lijst = ['a', 'b'];
    expect(verplaatst(lijst, 0, -1)).toBe(lijst);
    expect(verplaatst(lijst, 1, 1)).toBe(lijst);
    expect(verplaatst(lijst, -1, 1)).toBe(lijst);
  });
});
