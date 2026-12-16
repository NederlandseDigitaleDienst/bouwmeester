/** Invented plates for tests. No real people or organisations. */
import type { OrgPlaat, OrgPlaatNode } from '@/types/orgplaat';

export function plaat(over: Partial<OrgPlaat> & { slug: string }): OrgPlaat {
  return {
    id: over.slug,
    soort: 'gedateerd',
    peildatum: '2026-01-01',
    nav: over.slug,
    titel: `Plaat ${over.slug}`,
    bijschrift: 'Bijschrift.',
    bijschrift_abd: null,
    viewbox_hoogte: 800,
    bevroren_at: null,
    nodes: [],
    edges: [],
    zonder_plek: [],
    ...over,
  };
}

/** A plate with one org box, a group with a card in it, and people inside. */
export function samplePlaat(): OrgPlaat {
  const nodes: OrgPlaatNode[] = [
    { id: 'org-a', kind: 'org', layer: 'org', tone: 'bzk', label: 'Org A', st: [0, 0, 1000, 700, 1, 'Opdrachtgever'] },
    { id: 'grp-x', kind: 'group', layer: 'org', tone: 'ezk', st: [20, 100, 600, 500, 1, 'Groep X'] },
    { id: 'team-x', kind: 'card', layer: 'top', lines: ['Team X'], st: [40, 140, 400, 300, 1] },
    { id: 'p-a', kind: 'chip', layer: 'top', label: 'Persoon A', emp: 'bzk', abd: true, st: [700, 50, 200, 40, 1, '', 'Directeur'] },
    { id: 'p-b', kind: 'chip', layer: 'top', label: 'Persoon B', emp: 'extern', st: [60, 200, 200, 40, 1, '', 'Product owner\nTeam X'] },
    { id: 'team-x-c', kind: 'mini', layer: 'top', label: 'Persoon C', emp: 'odi', st: [60, 260, 100, 22, 1] },
    { id: 'team-x-d', kind: 'mini', layer: 'top', label: 'Persoon D', emp: 'odi', st: [170, 260, 100, 22, 1] },
    { id: 'gone', kind: 'mini', layer: 'top', label: 'Persoon E', emp: 'odi', st: [170, 300, 100, 22, 0] },
    { id: 'geld', kind: 'money', layer: 'top', label: '€ budget', st: [700, 400, 120, 30, 1] },
  ];
  return plaat({
    slug: '2026-01-01',
    nodes,
    edges: [
      { from: 'org-a', to: 'team-x', kind: 'opdracht', label: 'opdracht' },
      { from: 'p-a', to: 'geld', kind: 'geld', path: 'M{A.x+A.w},{A.y} V{B.y-2}' },
    ],
  });
}
