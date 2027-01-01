import { describe, expect, it } from 'vitest';
import {
  edgeKey,
  indexForSlug,
  listCsv,
  listRows,
  newestIndex,
  people,
  placeOptions,
  searchHits,
  summaryGroups,
  toPlate,
  type ListFilter,
} from './model';
import { plaat, samplePlaat } from './fixtures';

const base: ListFilter = { names: 'alle', plek: '', werkgever: '', query: '', sort: 'plek' };

describe('plates and slugs', () => {
  const platen = [
    plaat({ slug: 'a' }),
    plaat({ slug: 'b' }),
    plaat({ slug: 's1', soort: 'scenario', peildatum: null }),
    plaat({ slug: 's2', soort: 'scenario', peildatum: null }),
  ];

  it('opens on the newest dated plate', () => {
    expect(newestIndex(platen)).toBe(1);
    expect(indexForSlug(platen, undefined)).toBe(1);
    expect(indexForSlug(platen, 'onbekend')).toBe(1);
  });

  it('finds a slug and the aliases', () => {
    expect(indexForSlug(platen, 's2')).toBe(3);
    expect(indexForSlug(platen, 'toen')).toBe(0);
    expect(indexForSlug(platen, 'nu')).toBe(1);
    expect(indexForSlug(platen, 'straks')).toBe(2);
    expect(indexForSlug([], 'a')).toBe(-1);
  });

  it('keys edges on from, to, kind and path', () => {
    expect(edgeKey({ from: 'a', to: 'b', kind: 'geld' })).toBe('a|b|geld|');
    expect(edgeKey({ from: 'a', to: 'b', kind: 'geld', path: 'M0,0' })).toBe('a|b|geld|M0,0');
  });

  it('treats "extern" as the short employer code', () => {
    expect(toPlate(samplePlaat()).map['p-b'].emp).toBe('ext');
  });
});

describe('people', () => {
  const plate = toPlate(samplePlaat());

  it('lists visible people with the boxes around them, outer first', () => {
    const ps = people(plate);
    expect(ps.map((p) => p.id)).toEqual(['p-a', 'p-b', 'team-x-c', 'team-x-d']);
    const b = ps.find((p) => p.id === 'p-b')!;
    expect(b.place).toEqual(['Org A', 'Groep X', 'Team X']);
    expect(b.role).toBe('Product owner, Team X');
    expect(b.inner?.id).toBe('team-x');
  });

  it('offers the boxes with people as a tree', () => {
    expect(placeOptions(plate)).toEqual([
      { id: 'org-a', label: 'Org A', depth: 0 },
      { id: 'grp-x', label: 'Groep X', depth: 1 },
      { id: 'team-x', label: 'Team X', depth: 2 },
    ]);
  });
});

describe('listRows', () => {
  const plate = toPlate(samplePlaat());

  it('shows everyone with Alle', () => {
    const r = listRows(plate, base);
    expect(r.total).toBe(4);
    expect(r.rows.map((x) => x.naam)).toContain('Persoon C');
    expect(r.counts[0]).toEqual(['odi', 2]);
  });

  it('hides names without a surname with ABD, showing the role instead', () => {
    const r = listRows(plate, { ...base, names: 'abd' });
    expect(r.rows.map((x) => x.naam)).not.toContain('Persoon B');
    expect(r.rows.find((x) => x.naam === 'Product owner, Team X')?.muted).toBe(true);
    expect(r.rows.find((x) => x.naam === 'Persoon A')).toBeTruthy();
  });

  it('never matches a hidden name in the search', () => {
    expect(listRows(plate, { ...base, query: 'persoon c' }).total).toBe(1);
    expect(listRows(plate, { ...base, names: 'abd', query: 'persoon c' }).total).toBe(0);
  });

  it('counts per place and employer with Aantallen', () => {
    const r = listRows(plate, { ...base, names: 'aantallen' });
    expect(r.rows.map((x) => x.naam).sort()).toEqual(['1 persoon', '2 mensen', 'Persoon A']);
  });

  it('filters on place and employer, the place column starting below the chosen box', () => {
    const r = listRows(plate, { ...base, plek: 'grp-x', werkgever: 'odi' });
    expect(r.total).toBe(2);
    expect(r.rows[0].plek).toBe('Team X');
  });

  it('sorts on name', () => {
    const r = listRows(plate, { ...base, sort: 'naam' });
    expect(r.rows.map((x) => x.naam)).toEqual(['Persoon A', 'Persoon B', 'Persoon C', 'Persoon D']);
  });

  it('writes a CSV for a Dutch Excel', () => {
    const csv = listCsv([{ naam: 'Persoon; A', rol: '', werkgever: 'BZK', emp: 'bzk', plek: '', pad: ['Org A', 'Team X'] }]);
    expect(csv.startsWith('﻿Naam;Rol;Werkgever;Plek\r\n')).toBe(true);
    expect(csv).toContain('"Persoon; A";;BZK;Org A › Team X\r\n');
  });

  it('keeps Excel from running a name as a formula', () => {
    const csv = listCsv([{ naam: '=HYPERLINK("x")', rol: '-', werkgever: 'BZK', emp: 'bzk', plek: '', pad: [] }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")";'-;BZK;`);
  });

  it('shows the role for someone who does not want their name on the plate', () => {
    const p = samplePlaat();
    const zonder = toPlate({ ...p, nodes: p.nodes.map((n) => (n.kind === 'mini' ? { ...n, label: '' } : n)) });
    const r = listRows(zonder, base);
    expect(r.rows.every((x) => x.naam)).toBe(true);
    expect(r.rows.find((x) => x.naam === 'teamlid')?.muted).toBe(true);
  });
});

describe('searchHits', () => {
  const plate = toPlate(samplePlaat());

  it('matches people, cards and orgs on what is visible', () => {
    expect(searchHits(plate, 'alle', 'persoon c')).toEqual(['team-x-c']);
    expect(searchHits(plate, 'alle', 'team x')).toEqual(['team-x', 'p-b']);
    expect(searchHits(plate, 'alle', 'opdrachtgever')).toEqual(['org-a']);
    expect(searchHits(plate, 'alle', '  ')).toEqual([]);
  });

  it('does not match hidden names', () => {
    expect(searchHits(plate, 'abd', 'persoon c')).toEqual([]);
    expect(searchHits(plate, 'abd', 'persoon a')).toEqual(['p-a']);
    expect(searchHits(plate, 'aantallen', 'product owner')).toEqual([]);
  });

  it('skips nodes that are faded out', () => {
    expect(searchHits(plate, 'alle', 'persoon e')).toEqual([]);
  });
});

describe('summaryGroups', () => {
  it('counts people without a surname per innermost box and employer', () => {
    const groups = summaryGroups(toPlate(samplePlaat()));
    expect(groups).toHaveLength(1);
    expect(groups[0].counts).toEqual([
      ['odi', 2],
      ['ext', 1],
    ]);
    expect(groups[0].first).toMatchObject({ x: 60, y: 200 });
  });
});
