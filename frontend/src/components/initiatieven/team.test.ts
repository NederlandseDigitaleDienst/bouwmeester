import { expect, it } from 'vitest';
import type { InitiatiefDetail, InitiatiefPersoon } from '@/types';
import { gewoneRol, teamVan } from './team';

const persoon = (id: string, via: string[] = []): InitiatiefPersoon => ({ id, naam: `Persoon ${id}`, is_agent: false, via_eenheden: via });
const initiatief = {
  eenheden: [{ eenheid_naam: 'Lezers', rol: 'viewer' }, { eenheid_naam: 'Makers', rol: 'contributor' }],
  members: [
    { person_id: 'z', person_naam: 'Persoon z', rol: 'eigenaar' },
    { person_id: 'c', person_naam: 'Persoon c', rol: 'viewer' },
  ],
} as unknown as InitiatiefDetail;

it('puts eigenaren first and counts the highest role someone has', () => {
  const team = teamVan(initiatief, [persoon('a', ['Lezers']), persoon('b', ['Lezers', 'Makers']), persoon('c', ['Makers']), persoon('z')]);
  expect(team.map(({ id, rol, eigenRol }) => [id, rol, eigenRol])).toEqual([
    ['z', 'eigenaar', 'eigenaar'],
    ['b', 'contributor', undefined],
    ['c', 'contributor', 'viewer'],
    ['a', 'viewer', undefined],
  ]);
});

it('keeps a member the API leaves out, and leaves agents of an eenheid out', () => {
  const team = teamVan(initiatief, [{ ...persoon('agent', ['Makers']), is_agent: true }]);
  expect(team.map((lid) => lid.id)).toEqual(['z', 'c']);
});

it('takes the role most people have as the ordinary one, and bijdrager when it is a tie', () => {
  const team = (...rollen: string[]) => rollen.map((rol) => ({ rol }));
  expect(gewoneRol(team('eigenaar', 'eigenaar', 'contributor'))).toBe('eigenaar');
  expect(gewoneRol(team('eigenaar', 'contributor'))).toBe('contributor');
  expect(gewoneRol(team('viewer', 'viewer', 'eigenaar'))).toBe('viewer');
});
