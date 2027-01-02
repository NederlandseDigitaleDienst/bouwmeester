import { Vinkje } from '@/components/common/Vinkje';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PersonName } from '@/components/people/PersonName';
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
import { usePermissions } from '@/hooks/usePermissions';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { watVerandert } from '@/components/admin/voorstelTekst';
import { DoorgeefVenster, DoorgegevenVoorstellen } from '@/components/admin/VoorstellenDoorgeven';

const KEY = ['organisatie-voorstellen'];
const CHANGED = [KEY, ['organisatie'], ['people']];

type Regel =
  | { soort: 'groep'; id: string; eerste: OrganisatieVoorstel; ids: string[] }
  | { soort: 'voorstel'; id: string; voorstel: OrganisatieVoorstel; inGroep: boolean };

/** Proposals with one and the same reason stand together, with that reason once. */
function opReden(voorstellen: OrganisatieVoorstel[]): Regel[] {
  const groepen = new Map<string, OrganisatieVoorstel[]>();
  for (const v of voorstellen) {
    const reden = JSON.stringify([v.toelichting, v.bron_url]);
    groepen.set(reden, [...(groepen.get(reden) ?? []), v]);
  }
  return [...groepen.values()].flatMap((groep): Regel[] => {
    const inGroep = groep.length > 1;
    const rijen = groep.map((v): Regel => ({ soort: 'voorstel', id: v.id, voorstel: v, inGroep }));
    return inGroep
      ? [{ soort: 'groep', id: `groep-${groep[0].id}`, eerste: groep[0], ids: groep.map((v) => v.id) }, ...rijen]
      : rijen;
  });
}

function Reden({ voorstel }: { voorstel: OrganisatieVoorstel }) {
  return (
    <>
      <nldd-text size="sm"><p>{voorstel.toelichting}</p></nldd-text>
      {voorstel.bron_url && (
        <nldd-link href={voorstel.bron_url} target="_blank" size="sm" end-icon="external-link" text={`Bron: ${voorstel.bron_url.split('/')[2]}`} />
      )}
    </>
  );
}

function GroepRij({ regel, keuze, onKies }: {
  regel: Extract<Regel, { soort: 'groep' }>;
  keuze: ReadonlySet<string>;
  onKies: (aan: boolean) => void;
}) {
  const aantal = regel.ids.filter((id) => keuze.has(id)).length;
  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container gap="4">
          <Vinkje
            label={`Deze ${regel.ids.length} samen kiezen`}
            checked={aantal === regel.ids.length}
            deels={aantal > 0 && aantal < regel.ids.length}
            onChange={onKies}
          />
          <nldd-container gap="4" padding-left="32">
            <Reden voorstel={regel.eerste} />
          </nldd-container>
        </nldd-container>
      </nldd-cell>
    </nldd-list-item>
  );
}

function VoorstelRij({ voorstel, inGroep, gekozen, fout, onKies }: {
  voorstel: OrganisatieVoorstel;
  inGroep: boolean;
  gekozen: boolean;
  fout?: string;
  onKies: (aan: boolean) => void;
}) {
  const { titel, details } = watVerandert(voorstel);
  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container gap="4" padding-left={inGroep ? '32' : undefined}>
          <Vinkje label={titel} checked={gekozen} onChange={onKies} />
          <nldd-container gap="4" padding-left="32">
            <nldd-text size="sm" color="secondary">
              {details && <p>{details}</p>}
              <p>
                <PersonName id={voorstel.person_id} naam={voorstel.person_naam} />
                {voorstel.person_email && ` · ${voorstel.person_email}`}
              </p>
            </nldd-text>
            {!inGroep && <Reden voorstel={voorstel} />}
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
  const { data: alle, isLoading, isLoadingError, refetch } = useQuery({ queryKey: KEY, queryFn: getVoorstellen });
  const { isSuperAdmin } = usePermissions();
  const [doorgeven, setDoorgeven] = useState<OrganisatieVoorstel[]>();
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
  if (isLoadingError || !alle) return <LoadError what="De voorstellen" onRetry={refetch} />;

  const data = alle.filter((v) => !v.ligt_bij);

  // Only what is still on the screen: an agent can replace a proposal.
  const ids = data.filter((v) => keuze.has(v.id)).map((v) => v.id);
  const kies = (welke: string[], aan: boolean) => {
    setMelding(undefined);
    setKeuze((eerder) => {
      const nieuw = new Set(eerder);
      for (const id of welke) {
        if (aan) nieuw.add(id);
        else nieuw.delete(id);
      }
      return nieuw;
    });
  };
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
            Een agent stelt deze wijzigingen voor{isSuperAdmin ? '' : ', en je bent gevraagd erover te beslissen'}. Er
            verandert niets tot je ze goedkeurt. Een plaatsing of leiding
            geeft iemand met een account ook rechten in Bouwmeester. De toegangslijst verandert hier nooit.
          </p>
        </nldd-text>
      </nldd-container>
      {data.length === 0 ? (
        <EmptyState icon="inbox" title="Geen voorstellen om te beoordelen" />
      ) : (
        <>
          <Vinkje
            label={`Alles kiezen (${data.length})`}
            checked={ids.length === data.length}
            deels={ids.length > 0 && ids.length < data.length}
            onChange={(aan) => setKeuze(new Set(aan ? data.map((v) => v.id) : []))}
          />
          <InDelen rows={opReden(data)} wat="voorstellen">
            {(shown) => (
              <nldd-list appearance="box-base" accessible-label="Voorstellen">
                {shown.map((r) =>
                  r.soort === 'groep' ? (
                    <GroepRij key={r.id} regel={r} keuze={keuze} onKies={(aan) => kies(r.ids, aan)} />
                  ) : (
                    <VoorstelRij
                      key={r.id}
                      voorstel={r.voorstel}
                      inGroep={r.inGroep}
                      gekozen={keuze.has(r.id)}
                      fout={fouten[r.id]}
                      onKies={(aan) => kies([r.id], aan)}
                    />
                  ),
                )}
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
          {isSuperAdmin && (
            <NlddButton
              variant="secondary"
              text={ids.length > 0 ? `Geef door (${ids.length})` : 'Geef door'}
              disabled={beslis.isPending}
              onClick={() => {
                if (ids.length > 0) setDoorgeven(data.filter((v) => keuze.has(v.id)));
                else setMelding('Kies eerst een of meer voorstellen.');
              }}
            />
          )}
        </nldd-container>
      )}
      <DoorgegevenVoorstellen voorstellen={alle} />
      {doorgeven && (
        <DoorgeefVenster
          voorstellen={doorgeven}
          onClose={() => setDoorgeven(undefined)}
          onKlaar={(mislukt) => {
            setDoorgeven(undefined);
            setKeuze(new Set());
            setMelding(mislukt > 0 ? `${mislukt} van ${doorgeven.length} niet doorgegeven. De rest wel.` : undefined);
          }}
        />
      )}
    </nldd-container>
  );
}
