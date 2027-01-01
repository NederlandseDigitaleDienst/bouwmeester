import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dagInNederland, formatDateLong, formatDateShort, formatDateTimeShort, periodeTekst } from './dates';

describe('formatDateLong', () => {
  it('writes the date in full', () => {
    expect(formatDateLong('2026-12-29T12:00:00Z')).toBe('29 december 2026');
  });

  it('returns nothing for a missing date, not 1 January 1970', () => {
    expect(formatDateLong(null)).toBe('');
  });
});

describe('the short dates', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T12:00:00'));
  });
  afterEach(() => vi.useRealTimers());

  it('leave the year out in the current year', () => {
    expect(formatDateShort('2026-12-07')).toBe('7 dec.');
    expect(formatDateTimeShort('2026-12-07T10:30:00')).toBe('7 dec., 10:30');
  });

  it('name the year of a date in another year', () => {
    expect(formatDateShort('2027-01-05')).toBe('5 jan. 2027');
    vi.setSystemTime(new Date('2027-01-01T00:00:01'));
    expect(formatDateShort('2026-12-07')).toBe('7 dec. 2026');
    expect(formatDateTimeShort('2026-12-31T23:59:00')).toBe('31 dec. 2026, 23:59');
  });
});

describe('periodeTekst', () => {
  it('tells a start ahead from one that was', () => {
    expect(periodeTekst('2020-01-01')).toMatch(/^Sinds /);
    expect(periodeTekst('2999-01-01')).toMatch(/^Vanaf /);
    expect(periodeTekst('2020-01-01', '2020-06-30')).toContain(' t/m ');
  });
});

describe('dagInNederland', () => {
  it('takes the day over there, not in UTC', () => {
    expect(dagInNederland(new Date('2027-01-31T23:30:00Z'))).toBe('2027-02-01');
  });
});
