import { describe, expect, it } from 'vitest';
import { formatCurrencyCompact, formatPercentage } from './format';

describe('formatPercentage', () => {
  it('uses a decimal comma and always one decimal', () => {
    expect(formatPercentage(52)).toBe('52,0%');
    expect(formatPercentage(33.349)).toBe('33,3%');
  });
});

describe('formatCurrencyCompact', () => {
  it('writes millions the Dutch way', () => {
    expect(formatCurrencyCompact(1_500_000)).toBe('€\u00A01,5\u00A0mln');
    expect(formatCurrencyCompact(223_000_000)).toBe('€\u00A0223\u00A0mln');
  });
});
