import { describe, expect, it } from 'vitest';
import type { KringBeheer } from '@/api/smoelenboek';
import { smoelenboekVan, toSlug } from './smoelenboek';

const eenheden = [
  { id: 'dienst', parent_id: null },
  { id: 'afdeling', parent_id: 'dienst' },
  { id: 'team', parent_id: 'afdeling' },
];

const kring = (id: string, eenheidId: string, met_subeenheden = true): KringBeheer => ({
  id,
  naam: id,
  slug: id,
  eenheden: [{ organisatie_eenheid_id: eenheidId, naam: eenheidId, met_subeenheden }],
  samenwerkingsverbanden: [],
});

describe('smoelenboekVan', () => {
  it('finds the one of the eenheid itself and the one above it', () => {
    const k = kring('k', 'dienst');
    expect(smoelenboekVan({ id: 'dienst' }, eenheden, [k])).toEqual({ own: [k], above: [] });
    expect(smoelenboekVan({ id: 'team' }, eenheden, [k])).toEqual({ own: [], above: [{ kring: k, via: 'dienst' }] });
  });

  it('does not count one that leaves out what is below', () => {
    expect(smoelenboekVan({ id: 'team' }, eenheden, [kring('k', 'dienst', false)])).toEqual({ own: [], above: [] });
  });

  it('stops at a circle in the tree', () => {
    const rond = [{ id: 'a', parent_id: 'b' }, { id: 'b', parent_id: 'a' }];
    expect(smoelenboekVan({ id: 'a' }, rond, [])).toEqual({ own: [], above: [] });
  });
});

describe('toSlug', () => {
  it('makes what the server accepts', () => {
    expect(toSlug('  Coördinatie & Één (Zuid) ')).toBe('coordinatie-een-zuid');
  });
});
