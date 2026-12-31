import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDateLong, formatDateShort } from './dates';

describe('formatDateLong', () => {
  it('writes the date in full', () => {
    expect(formatDateLong('2026-12-29T12:00:00Z')).toBe('29 december 2026');
  });

  it('returns nothing for a missing date, not 1 January 1970', () => {
    expect(formatDateLong(null)).toBe('');
  });
});

describe('formatDateShort', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2027-01-01T12:00:00') }));
  afterEach(() => vi.useRealTimers());

  it('leaves out this year, and names any other', () => {
    expect(formatDateShort('2027-01-04')).not.toMatch(/20\d\d/);
    expect(formatDateShort('2026-12-31')).toMatch(/2026/);
  });
});
