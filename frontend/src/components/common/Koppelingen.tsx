import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getKoppelingen, type Koppeling, type KoppelingenVan } from '@/api/koppelingen';
import { DetailSection } from '@/components/common/DetailSection';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { useOpenDing } from '@/hooks/useOpenDing';
import { queryKeys } from '@/hooks/queryKeys';
import {
  CASUSTEAM_ROL_LABELS,
  INITIATIEF_ROL_LABELS,
  LEAD_CONTACT_ROL_LABELS,
  OPDRACHT_CONTACT_ROL_LABELS,
  STAKEHOLDER_ROL_LABELS,
} from '@/types';

type Soort = Koppeling['soort'];

const TITELS: [Soort, string][] = [
  ['initiatief', 'Initiatieven'],
  ['lead', 'Leads'],
  ['casus', 'Casussen'],
  ['vraag', 'Onderzoeksvragen'],
  ['opdracht', 'Opdrachten'],
  ['node', 'Onderwerpen'],
];

const ROLLEN: Record<Soort, Record<string, string>> = {
  initiatief: INITIATIEF_ROL_LABELS,
  lead: LEAD_CONTACT_ROL_LABELS,
  casus: CASUSTEAM_ROL_LABELS,
  vraag: {},
  opdracht: OPDRACHT_CONTACT_ROL_LABELS,
  node: STAKEHOLDER_ROL_LABELS,
};
const ALTIJD: Record<string, string> = {
  verantwoordelijke: 'Verantwoordelijke',
  aanbrenger: 'Bracht hem binnen',
  opdrachtgever: 'Opdrachtgever',
  opdrachtnemer: 'Opdrachtnemer',
};

const EERST = 5;

interface KoppelingenProps {
  van: KoppelingenVan;
  id: string;
  /** Name of what they hang on, for the way back. */
  naam: string;
  /** Kinds this window already shows elsewhere. */
  zonder?: Soort[];
  /** Closes this window. Needed when what is opened already stands under it. */
  onClose?: () => void;
}

/**
 * The ways back: a lead names its organisation, and here the organisation
 * leads to the lead. One section per kind, and nothing where there is nothing.
 */
export function Koppelingen({ van, id, naam, zonder = [], onClose }: KoppelingenProps) {
  const { data = [] } = useQuery({
    queryKey: queryKeys.koppelingen(van, id),
    queryFn: () => getKoppelingen(van, id),
    // Anything in the app can change it, so look again at every opening.
    staleTime: 0,
  });
  return (
    <>
      {TITELS.filter(([soort]) => !zonder.includes(soort)).map(([soort, titel]) => {
        const rijen = data.filter((k) => k.soort === soort);
        return rijen.length > 0 && <Groep key={soort} titel={titel} rijen={rijen} naam={naam} onClose={onClose} />;
      })}
    </>
  );
}

function Groep({ titel, rijen, naam, onClose }: { titel: string; rijen: Koppeling[]; naam: string; onClose?: () => void }) {
  const [alles, setAlles] = useState(false);
  const { open, isOpen } = useOpenDing();
  const { nodeLabel } = useVocabulary();
  const onder = (k: Koppeling) =>
    [
      k.node_type && nodeLabel(k.node_type),
      k.begrotingsjaar,
      ...k.rollen.map((rol) => ROLLEN[k.soort][rol] ?? ALTIJD[rol] ?? rol),
      k.afgesloten && 'Afgesloten',
    ].filter(Boolean).join(' · ');
  return (
    <DetailSection title={titel} count={rijen.length}>
      <nldd-list appearance="simple" accessible-label={`${titel} bij ${naam}`}>
        {(alles ? rijen : rijen.slice(0, EERST)).map((k) => (
          <NlddListItemButton
            key={k.id}
            size="sm"
            onClick={() => {
              if (isOpen(k)) onClose?.();
              else open(k, naam);
            }}
          >
            <nldd-text-cell text={k.titel} supporting-text={onder(k)} />
            <nldd-icon-cell icon="chevron-right" size="16" color="secondary" />
          </NlddListItemButton>
        ))}
      </nldd-list>
      {rijen.length > EERST && !alles && (
        <NlddButton text={`Toon alle ${rijen.length}`} variant="accent-transparent" size="sm" onClick={() => setAlles(true)} />
      )}
    </DetailSection>
  );
}
