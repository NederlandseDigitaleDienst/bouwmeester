import { describe, expect, it } from 'vitest';
import { sorteer } from './sorteer';

const namen = (rijen: { naam: string }[]) => rijen.map((r) => r.naam).join('');

describe('sorteer', () => {
  const rijen = [
    { naam: 'a', datum: '2027-02-01', bedrag: 10 },
    { naam: 'b', datum: null, bedrag: null },
    { naam: 'c', datum: '2026-12-31', bedrag: 9 },
    { naam: 'd', datum: '2027-02-01', bedrag: 0 },
  ];

  it('zet wat leeg is achteraan, ook aflopend', () => {
    expect(namen(sorteer(rijen, (r) => r.datum))).toBe('cadb');
    expect(namen(sorteer(rijen, (r) => r.datum, true))).toBe('adcb');
  });

  it('vergelijkt getallen als getal, en nul is niet leeg', () => {
    expect(namen(sorteer(rijen, (r) => r.bedrag))).toBe('dcab');
  });

  it('laat de oorspronkelijke lijst staan', () => {
    sorteer(rijen, (r) => r.bedrag);
    expect(namen(rijen)).toBe('abcd');
  });
});
