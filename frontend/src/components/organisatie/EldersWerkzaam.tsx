import { useNavigate } from 'react-router-dom';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useOrganisatieElders } from '@/hooks/useOrganisatie';
import { formatFunctie } from '@/types';
import { dienstverbandTekst, plaatsingPeriode } from '@/utils/dienstverband';

/** Who is employed by this eenheid and works in another one. They are no members here. */
export function EldersWerkzaam({ eenheidId }: { eenheidId: string }) {
  const navigate = useNavigate();
  const { data: mensen = [] } = useOrganisatieElders(eenheidId);
  if (mensen.length === 0) return null;
  return (
    <nldd-container gap="12">
      <nldd-title size="display-5"><h3>In dienst, werkt elders ({mensen.length})</h3></nldd-title>
      <nldd-list accessible-label="In dienst, werkt elders">
        {mensen.map((m) => (
          <NlddListItemButton
            key={`${m.person_id}-${m.organisatie_eenheid_id}`}
            onClick={() => navigate(`/organisatie?eenheid=${m.organisatie_eenheid_id}`)}
          >
            <nldd-text-cell
              text={m.person_naam}
              supporting-text={[
                formatFunctie(m.functie ?? undefined),
                m.organisatie_eenheid_naam,
                dienstverbandTekst(m.dienstverband),
                plaatsingPeriode(m.start_datum, m.eind_datum),
              ].filter(Boolean).join(' · ')}
            />
            <nldd-spacer-cell size="8" />
            <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
          </NlddListItemButton>
        ))}
      </nldd-list>
    </nldd-container>
  );
}
