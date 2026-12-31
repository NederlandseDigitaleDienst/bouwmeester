import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTaskOverdue } from './taskStatus';

describe('isTaskOverdue', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2027-01-01T00:30:00') }));
  afterEach(() => vi.useRealTimers());

  it('counts yesterday, also across the turn of the year, but not today', () => {
    expect(isTaskOverdue({ status: 'open', due_date: '2026-12-31' })).toBe(true);
    expect(isTaskOverdue({ status: 'open', due_date: '2027-01-01' })).toBe(false);
  });

  it('leaves out what is closed or has no deadline', () => {
    expect(isTaskOverdue({ status: 'done', due_date: '2026-12-01' })).toBe(false);
    expect(isTaskOverdue({ status: 'cancelled', due_date: '2026-12-01' })).toBe(false);
    expect(isTaskOverdue({ status: 'open', due_date: null })).toBe(false);
  });
});
