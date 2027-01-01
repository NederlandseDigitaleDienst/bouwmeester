import { useRef, useState } from 'react';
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
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { formatFunctie } from '@/types';
import { formatDateLong } from '@/utils/dates';
import { dienstverbandTekst, plaatsingWijzigingTekst } from '@/utils/dienstverband';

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
        details: regel(
          `Vanaf ${datum}`,
          v.eind_datum && `t/m ${formatDateLong(v.eind_datum)}`,
          v.dienstverband && dienstverbandTekst(v.dienstverband, v.werkgever_naam),
          v.functietitel,
          onder,
        ),
      };
    case 'plaatsing_wijzigen':
      return {
        titel: `De plaatsing van ${v.person_naam} in ${eenheid} verandert`,
        details: regel(...plaatsingWijzigingTekst(v.wijzigingen ?? {}), onder),
      };
    case 'plaatsing_verwijderen':
      return {
        titel: `De plaatsing van ${v.person_naam} in ${eenheid} wordt verwijderd`,
        details: regel('Alsof die er nooit was, ook in het verleden', onder),
      };
    case 'einde_plaatsing':
      return { titel: `${v.person_naam} gaat weg uit ${eenheid}`, details: regel(`Laatste dag ${datum}`, onder) };
    case 'functie':
      return {
        titel: v.functie ? `${v.person_naam} wordt ${formatFunctie(v.functie)}` : `${v.person_naam} krijgt geen functie meer`,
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
    case 'leidinggevende_weg':
      return {
        titel: `${v.person_naam} leidt ${eenheid} niet meer`,
        details: regel(`Vanaf ${datum}`, 'Er komt geen opvolger', onder),
      };
    case 'naam':
      return { titel: `${v.person_naam} heet voortaan ${v.naam}`, details: '' };
    case 'email_toevoegen':
      return {
        titel: `${v.person_naam} krijgt het adres ${v.email}`,
        details: v.op_toegangslijst
          ? 'Dit adres staat op de toegangslijst: wie ermee inlogt, kan meteen in dit profiel'
          : 'Dit adres staat niet op de toegangslijst en komt er ook niet op',
      };
    case 'email_verwijderen':
      return {
        titel: `Het adres ${v.email} gaat weg bij ${v.person_naam}`,
        details: v.op_toegangslijst ? 'Het blijft op de toegangslijst staan' : '',
      };
  }
}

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
            aan={aantal === regel.ids.length}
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
          <Vinkje label={titel} aan={gekozen} onChange={onKies} />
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
            Een agent stelt deze wijzigingen voor. Er verandert niets tot je ze goedkeurt. Een plaatsing of leiding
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
            aan={ids.length === data.length}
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
        </nldd-container>
      )}
    </nldd-container>
  );
}
