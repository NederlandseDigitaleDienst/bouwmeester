import type { NodeStakeholder, Person, StakeholderAssessment } from '@/types';

/** One person around a node: their roles, and how they stand, when that was recorded. */
export interface Betrokkene {
  personId: string;
  naam: string;
  /** Not there when the person is in nobody's list, such as one who left. */
  person?: Person;
  rollen: NodeStakeholder[];
  assessment?: StakeholderAssessment;
}

/**
 * The people with a role and the people with an assessment as one list, one
 * row per person. Eigenaren first, then the other roles, then who has none.
 */
export function mergeBetrokkenen(
  stakeholders: NodeStakeholder[],
  assessments: StakeholderAssessment[],
  people: Person[],
): Betrokkene[] {
  const rows = new Map<string, Betrokkene>();
  for (const s of stakeholders) {
    const row = rows.get(s.person.id);
    if (row) row.rollen.push(s);
    else rows.set(s.person.id, { personId: s.person.id, naam: s.person.naam, person: s.person, rollen: [s] });
  }
  for (const assessment of assessments) {
    const row = rows.get(assessment.person_id);
    if (row) row.assessment = assessment;
    else
      rows.set(assessment.person_id, {
        personId: assessment.person_id,
        naam: assessment.person_naam,
        person: people.find((p) => p.id === assessment.person_id),
        rollen: [],
        assessment,
      });
  }
  const rank = (row: Betrokkene) =>
    row.rollen.some((r) => r.rol === 'eigenaar') ? 0 : row.rollen.length > 0 ? 1 : 2;
  return [...rows.values()].sort((a, b) => rank(a) - rank(b));
}
