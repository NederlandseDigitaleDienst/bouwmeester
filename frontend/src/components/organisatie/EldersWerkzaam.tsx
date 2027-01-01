import { PersonRow } from '@/components/people/PersonRow';
import { useOrganisatieElders } from '@/hooks/useOrganisatie';
import { dienstverbandTekst, plaatsingPeriode } from '@/utils/dienstverband';

/** Who is employed by this eenheid and works in another one. They are no members here. */
export function EldersWerkzaam({ eenheidId }: { eenheidId: string }) {
  const { data: mensen = [] } = useOrganisatieElders(eenheidId);
  if (mensen.length === 0) return null;
  return (
    <nldd-container gap="12">
      <nldd-title size="display-5"><h3>In dienst, werkt elders ({mensen.length})</h3></nldd-title>
      <nldd-list appearance="simple" accessible-label="In dienst, werkt elders">
        {mensen.map((m) => (
          <PersonRow
            key={`${m.person_id}-${m.organisatie_eenheid_id}`}
            person={{ id: m.person_id, naam: m.person_naam, functie: m.functie ?? undefined }}
            details={[
              m.organisatie_eenheid_naam,
              dienstverbandTekst(m.dienstverband),
              plaatsingPeriode(m.start_datum, m.eind_datum),
            ]}
          />
        ))}
      </nldd-list>
    </nldd-container>
  );
}
