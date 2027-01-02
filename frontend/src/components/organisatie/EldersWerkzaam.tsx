import { DetailSection } from '@/components/common/DetailSection';
import { Lijst } from '@/components/common/LijstRij';
import { PersonRow } from '@/components/people/PersonRow';
import { useOrganisatieElders } from '@/hooks/useOrganisatie';
import type { PersonElders } from '@/types';
import { werktHierTekst } from '@/utils/dienstverband';
import { periodeTekst } from '@/utils/dates';
import { eenheidNaam } from '@/utils/eenheid';

/** One entry per person, with every eenheid they work in. */
function perPersoon(plekken: PersonElders[]): PersonElders[][] {
  const personen = new Map<string, PersonElders[]>();
  for (const plek of plekken) personen.set(plek.person_id, [...(personen.get(plek.person_id) ?? []), plek]);
  return [...personen.values()];
}

const uniek = (teksten: (string | null | undefined)[]) => [...new Set(teksten.filter(Boolean))].join(', ');

/** Who is employed by this eenheid and works in another one. They are no members here. */
export function EldersWerkzaam({ eenheidId, hier }: {
  eenheidId: string;
  /** Who also works here, and so is in the list above this one too. */
  hier: ReadonlySet<string>;
}) {
  const { data = [] } = useOrganisatieElders(eenheidId);
  const mensen = perPersoon(data).map((plekken) => ({ id: plekken[0].person_id, plekken }));
  if (mensen.length === 0) return null;
  const ookHier = mensen.filter((m) => hier.has(m.id)).length;
  return (
    <DetailSection title={`In dienst, werkt elders (${mensen.length}${ookHier > 0 ? `, van wie ${ookHier} ook hier` : ''})`}>
      <Lijst rijen={mensen} wat="personen" label="In dienst, werkt elders">
        {({ id, plekken }) => (
          <PersonRow
            key={id}
            person={{ id, naam: plekken[0].person_naam, functie: uniek(plekken.map((p) => p.functie)) || undefined }}
            details={[
              uniek(plekken.map((p) => eenheidNaam(p.organisatie_eenheid_naam, p.onderdeel_van))),
              uniek(plekken.map((p) => werktHierTekst(p.dienstverband, true))),
              // With more than one place a period no longer says which one it is about.
              plekken.length === 1 ? periodeTekst(plekken[0].start_datum, plekken[0].eind_datum) : null,
            ]}
          />
        )}
      </Lijst>
    </DetailSection>
  );
}
