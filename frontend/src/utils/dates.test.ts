import { describe, expect, it } from 'vitest';
import { formatDateLong } from './dates';

describe('formatDateLong', () => {
  it('writes the date in full', () => {
    expect(formatDateLong('2026-12-29T12:00:00Z')).toBe('29 december 2026');
  });

  it('returns nothing for a missing date, not 1 January 1970', () => {
    expect(formatDateLong(null)).toBe('');
  });
});
