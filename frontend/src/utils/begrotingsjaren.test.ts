import { describe, expect, it } from 'vitest';
import { begrotingsjaarOptions } from './begrotingsjaren';

describe('begrotingsjaarOptions', () => {
  it('offers next year while only this year has opdrachten', () => {
    expect(begrotingsjaarOptions([2026, 2026], 2026)).toEqual([2027, 2026, 2025]);
  });

  it('keeps every other year that has opdrachten, once and in order', () => {
    expect(begrotingsjaarOptions([2022, 2030, 2026, 2022], 2026)).toEqual([2030, 2027, 2026, 2025, 2022]);
  });

  it('works without opdrachten', () => {
    expect(begrotingsjaarOptions([], 2027)).toEqual([2028, 2027, 2026]);
  });
});
