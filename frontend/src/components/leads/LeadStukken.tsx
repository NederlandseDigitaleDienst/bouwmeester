import { useCallback, useEffect, useRef, useState } from 'react';

import { DetailSection } from '@/components/common/DetailSection';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useNlddEvent } from '@/components/nldd/events';
import { useFollowLeadTerm, useLeadStukken, useUnfollowLeadTerm } from '@/hooks/useLeads';
import { PARLEMENTAIR_TYPE_LABELS, type LeadTerm } from '@/types';
import { formatDateLong } from '@/utils/dates';

const EERST = 5;

/** Kamerstukken, nieuws en bekendmakingen over deze lead, en de termen die hij volgt. */
export function LeadStukken({ leadId }: { leadId: string }) {
  const { data } = useLeadStukken(leadId);
  const [alles, setAlles] = useState(false);
  if (!data) return null;
  const zichtbaar = alles ? data.stukken : data.stukken.slice(0, EERST);

  return (
    <DetailSection title="Kamerstukken en nieuws" count={data.totaal}>
      {zichtbaar.length > 0 && (
        <nldd-list appearance="simple" accessible-label="Kamerstukken en nieuws">
          {zichtbaar.map((stuk) => (
            <nldd-list-item
              key={stuk.id}
              size="sm"
              {...(stuk.document_url ? { href: stuk.document_url, target: '_blank' } : {})}
            >
              <nldd-text-cell
                text={stuk.titel}
                supporting-text={[
                  PARLEMENTAIR_TYPE_LABELS[stuk.type] ?? stuk.type,
                  stuk.datum && formatDateLong(stuk.datum),
                  stuk.termen.length > 0 && `noemt ${stuk.termen.join(', ')}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              />
            </nldd-list-item>
          ))}
        </nldd-list>
      )}
      {!alles && data.stukken.length > EERST && (
        <nldd-container layout="row">
          <NlddButton
            variant="neutral-transparent"
            size="sm"
            text={data.totaal > data.stukken.length ? `Toon de nieuwste ${data.stukken.length}` : 'Toon alle'}
            accessibleLabel="Meer Kamerstukken en nieuws tonen"
            onClick={() => setAlles(true)}
          />
        </nldd-container>
      )}
      <TermenVeld leadId={leadId} termen={data.volgt} />
    </DetailSection>
  );
}

/** De gevolgde termen als tokens: typen en Enter volgt, een kruisje stopt. */
function TermenVeld({ leadId, termen }: { leadId: string; termen: LeadTerm[] }) {
  const ref = useRef<HTMLElement & { values?: string[] }>(null);
  const volg = useFollowLeadTerm();
  const stop = useUnfollowLeadTerm();

  const herstel = useCallback(() => {
    if (ref.current) ref.current.values = termen.map((t) => t.term);
  }, [termen]);
  useEffect(herstel, [herstel]);

  useNlddEvent(ref, 'change', (event: Event) => {
    const values = (event as CustomEvent<{ values?: string[] }>).detail?.values ?? [];
    const nieuw = values.find((v) => !termen.some((t) => t.term === v));
    const weg = termen.find((t) => !values.includes(t.term));
    // Lukt het niet, dan toont het veld weer wat er echt gevolgd wordt.
    if (nieuw) volg.mutate({ leadId, term: nieuw }, { onError: herstel });
    else if (weg) stop.mutate({ leadId, termId: weg.id }, { onError: herstel });
  });

  return (
    <nldd-form-field
      label="Volg een woord of naam"
      help-text="Nieuwe Kamerstukken, nieuwsberichten en bekendmakingen die het noemen, komen hier te staan."
    >
      <nldd-token-field ref={ref} allow-custom placeholder="Bijvoorbeeld de naam van de organisatie">
        <nldd-menu />
      </nldd-token-field>
    </nldd-form-field>
  );
}
