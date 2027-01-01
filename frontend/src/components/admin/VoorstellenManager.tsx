import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  beslisVoorstellen,
  getVoorstellen,
  type Besluit,
  type OrganisatieVoorstel,
} from '@/api/organisatieVoorstellen';
import { EmptyState } from '@/components/common/EmptyState';
import { InDelen } from '@/components/common/InDelen';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { DIENSTVERBAND_LABELS, formatFunctie } from '@/types';
import { formatDateLong } from '@/utils/dates';

const KEY = ['organisatie-voorstellen'];
const CHANGED = [KEY, ['organisatie'], ['people']];

/** What changes, in words of our own: the explanation of the agent stands apart. */
function watVerandert(v: OrganisatieVoorstel): { titel: string; details: string } {
  const eenheid = v.eenheid_naam ?? '';
  const onder = v.eenheid_onder && `Onder ${v.eenheid_onder}`;
  const datum = v.datum ? formatDateLong(v.datum) : '';
  const regel = (...delen: (string | null | undefined | false)[]) => delen.filter(Boolean).join(' · ');
  switch (v.soort) {
    case 'plaatsing':
      return {
        titel: `${v.person_naam} komt in ${eenheid}`,
        details: regel(`Vanaf ${datum}`, v.dienstverband && DIENSTVERBAND_LABELS[v.dienstverband], onder),
      };
    case 'einde_plaatsing':
      return { titel: `${v.person_naam} gaat weg uit ${eenheid}`, details: regel(`Laatste dag ${datum}`, onder) };
    case 'functie':
      return {
        titel: `${v.person_naam} wordt ${formatFunctie(v.functie)}`,
        details: v.person_functie ? `Functie nu: ${formatFunctie(v.person_functie)}` : 'Nu geen functie ingevuld',
      };
    case 'leidinggevende':
      return {
        titel: `${v.person_naam} gaat ${eenheid} leiden`,
        details: regel(
          `Vanaf ${datum}`,
          v.huidige_leidinggevende ? `In plaats van ${v.huidige_leidinggevende}` : 'Nu geen leidinggevende',
          onder,
        ),
      };
  }
}

function Vinkje({ label, aan, deels, onChange }: {
  label: string;
  aan: boolean;
  deels?: boolean;
  onChange: (aan: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', (e) => {
    const checked = (e as CustomEvent<{ checked?: boolean }>).detail?.checked;
    if (typeof checked === 'boolean') onChange(checked);
  });
  return <nldd-checkbox-field ref={ref} label={label} checked={orUndef(aan)} indeterminate={orUndef(deels)} />;
}

function VoorstelRij({ voorstel, gekozen, fout, onKies }: {
  voorstel: OrganisatieVoorstel;
  gekozen: boolean;
  fout?: string;
  onKies: (aan: boolean) => void;
}) {
  const { titel, details } = watVerandert(voorstel);
  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container gap="4">
          <Vinkje label={titel} aan={gekozen} onChange={onKies} />
          <nldd-container gap="4" padding-left="32">
            <nldd-text size="sm" color="secondary">
              <p>{details}</p>
              {voorstel.person_email && <p>{voorstel.person_email}</p>}
            </nldd-text>
            <nldd-text size="sm"><p>{voorstel.toelichting}</p></nldd-text>
            {voorstel.bron_url && (
              <nldd-link href={voorstel.bron_url} target="_blank" size="sm" end-icon="external-link" text={`Bron: ${voorstel.bron_url.split('/')[2]}`} />
            )}
            {voorstel.geeft_rechten && (
              <nldd-container width="fit-content">
                <nldd-tag text="Geeft rechten" color="warning" size="sm" />
              </nldd-container>
            )}
            {fout && <nldd-text size="sm" color="critical"><p>Niet doorgevoerd: {fout}</p></nldd-text>}
          </nldd-container>
        </nldd-container>
      </nldd-cell>
    </nldd-list-item>
  );
}

/** Changes an agent proposes for people and managers, decided on as a series. */
export function VoorstellenManager() {
  const { data, isLoading, isLoadingError, refetch } = useQuery({ queryKey: KEY, queryFn: getVoorstellen });
  const [keuze, setKeuze] = useState<ReadonlySet<string>>(new Set());
  const [fouten, setFouten] = useState<Record<string, string>>({});
  const [melding, setMelding] = useState<string>();
  const beslis = useMutationWithError({
    mutationFn: ({ besluit, ids }: { besluit: Besluit; ids: string[] }) => beslisVoorstellen(besluit, ids),
    errorMessage: 'Beslissen is niet gelukt',
    invalidateKeys: CHANGED,
    onSuccess: (uitkomst) => {
      const mislukt = uitkomst.filter((u) => !u.gelukt);
      setFouten(Object.fromEntries(mislukt.map((u) => [u.id, u.reden ?? 'onbekende reden'])));
      setMelding(
        mislukt.length > 0 ? `${mislukt.length} van ${uitkomst.length} niet doorgevoerd. De rest is verwerkt.` : undefined,
      );
      setKeuze(new Set());
    },
  });

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError || !data) return <LoadError what="De voorstellen" onRetry={refetch} />;

  // Only what is still on the screen: an agent can replace a proposal.
  const ids = data.filter((v) => keuze.has(v.id)).map((v) => v.id);
  const kies = (id: string, aan: boolean) =>
    setKeuze((eerder) => {
      const nieuw = new Set(eerder);
      if (aan) nieuw.add(id);
      else nieuw.delete(id);
      return nieuw;
    });
  const knop = (besluit: Besluit, text: string, variant: 'primary' | 'secondary') => (
    <NlddButton
      variant={variant}
      text={ids.length > 0 ? `${text} (${ids.length})` : text}
      loading={beslis.isPending && beslis.variables.besluit === besluit}
      disabled={beslis.isPending}
      onClick={() => {
        if (ids.length > 0) beslis.mutate({ besluit, ids });
        else setMelding('Kies eerst een of meer voorstellen.');
      }}
    />
  );

  return (
    <nldd-container gap="16">
      <nldd-container gap="4">
        <nldd-title size="display-5"><h2>Voorstellen voor de organisatie</h2></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Een agent stelt deze wijzigingen voor. Er verandert niets tot je ze goedkeurt. Een plaatsing of leiding
            geeft iemand met een account ook rechten in Bouwmeester.
          </p>
        </nldd-text>
      </nldd-container>
      {data.length === 0 ? (
        <EmptyState icon="inbox" title="Geen voorstellen om te beoordelen" />
      ) : (
        <>
          <Vinkje
            label={`Alles kiezen (${data.length})`}
            aan={ids.length === data.length}
            deels={ids.length > 0 && ids.length < data.length}
            onChange={(aan) => setKeuze(new Set(aan ? data.map((v) => v.id) : []))}
          />
          <InDelen rows={data} wat="voorstellen">
            {(shown) => (
              <nldd-list appearance="box-base" accessible-label="Voorstellen">
                {shown.map((v) => (
                  <VoorstelRij
                    key={v.id}
                    voorstel={v}
                    gekozen={keuze.has(v.id)}
                    fout={fouten[v.id]}
                    onKies={(aan) => {
                      setMelding(undefined);
                      kies(v.id, aan);
                    }}
                  />
                ))}
              </nldd-list>
            )}
          </InDelen>
        </>
      )}
      {melding && <nldd-text size="sm" color="critical"><p role="alert">{melding}</p></nldd-text>}
      {data.length > 0 && (
        <nldd-container layout="wrap" gap="12">
          {knop('goedkeuren', 'Keur goed', 'primary')}
          {knop('afwijzen', 'Wijs af', 'secondary')}
        </nldd-container>
      )}
    </nldd-container>
  );
}
