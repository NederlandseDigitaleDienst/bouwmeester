import { describe, expect, it } from 'vitest';
import css from '@/components/orgplaat/orgplaat.css?raw';
import { verdeling, WERKGEVER_KLEUREN, werkgeverKleur } from './werkgever';

describe('the color of an employer', () => {
  it('is the same as on the orgplaat', () => {
    for (const [code, kleur] of Object.entries(WERKGEVER_KLEUREN)) {
      expect(css).toContain(`--${code}: var(--semantics-categories-${kleur}-tinted-content-color);`);
    }
  });

  it('is gray for who has none', () => {
    expect(werkgeverKleur({ kleur: null })).toBe('neutral');
    expect(werkgeverKleur({ kleur: 'onbekend' })).toBe('neutral');
  });
});

describe('verdeling', () => {
  it('counts each person once per employer, the largest first', () => {
    const a = { id: 'a', naam: 'A', kort: 'A' };
    const b = { id: 'b', naam: 'B', kort: 'B' };
    const telling = verdeling([
      { id: '1', werkgevers: [a] },
      { id: '2', werkgevers: [b] },
      { id: '2', werkgevers: [b] },
      { id: '3', werkgevers: [b, a] },
      { id: '4', werkgevers: [b] },
    ]);
    expect(telling.map((t) => [t.werkgever.kort, t.aantal])).toEqual([['B', 3], ['A', 2]]);
  });
});
