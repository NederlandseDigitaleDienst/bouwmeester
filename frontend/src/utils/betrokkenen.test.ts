import { describe, expect, it } from 'vitest';
import type { NodeStakeholder, Person, StakeholderAssessment } from '@/types';
import { mergeBetrokkenen } from './betrokkenen';

const person = (id: string) => ({ id, naam: `Persoon ${id}` }) as Person;
const role = (id: string, rol: string) => ({ id: `${id}-${rol}`, rol, person: person(id) }) as NodeStakeholder;
const assessment = (id: string) => ({ id: `a-${id}`, person_id: id, person_naam: `Persoon ${id}` }) as StakeholderAssessment;

describe('mergeBetrokkenen', () => {
  it('gives everyone one row, with and without a role, eigenaren first', () => {
    const rows = mergeBetrokkenen(
      [role('a', 'adviseur'), role('b', 'eigenaar'), role('a', 'betrokken')],
      [assessment('c'), assessment('a')],
      [person('c')],
    );
    expect(rows.map((r) => [r.personId, r.rollen.map((x) => x.rol), r.assessment?.id])).toEqual([
      ['b', ['eigenaar'], undefined],
      ['a', ['adviseur', 'betrokken'], 'a-a'],
      ['c', [], 'a-c'],
    ]);
  });

  it('keeps someone who is in no list of people', () => {
    expect(mergeBetrokkenen([], [assessment('weg')], [])[0]).toMatchObject({ naam: 'Persoon weg', person: undefined });
  });
});
