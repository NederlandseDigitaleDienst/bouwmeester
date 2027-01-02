import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PersonName } from '@/components/people/PersonName';
import { DingLink } from '@/components/common/DingLink';
import { bevestigVertrek, getVertrokken, wijsVertrekAf, type Vertrek } from '@/api/vertrek';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { Input } from '@/components/common/Input';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { formatFunctie, functieVan } from '@/types';
import { formatDateLong, todayISO } from '@/utils/dates';
import { eenheidNaam } from '@/utils/eenheid';

const KEY = ['vertrokken'];
const CHANGED = [KEY, ['sync-status'], ['organisatie'], ['people']];

/** What ends, one line per eenheid: "Ministerie van Test, met de leiding". */
function watEindigt({ plaatsingen, leidt }: Vertrek): { id: string; naam: string; detail: string }[] {
  const leiding = new Set(leidt.map((l) => l.eenheid_id));
  const regels = plaatsingen.map((p) => ({
    id: p.eenheid_id,
    naam: eenheidNaam(p.eenheid_naam, p.onderdeel_van),
    detail: [functieVan({ functietitel: p.functietitel }), leiding.delete(p.eenheid_id) ? 'Geeft leiding' : null].filter(Boolean).join(' · '),
  }));
  const alleenLeiding = leidt.filter((l) => leiding.has(l.eenheid_id));
  return [...regels, ...alleenLeiding.map((l) => ({ id: l.eenheid_id, naam: eenheidNaam(l.eenheid_naam, l.onderdeel_van), detail: 'Geeft leiding' }))];
}

function VertrekCard({ vertrek }: { vertrek: Vertrek }) {
  const [per, setPer] = useState(vertrek.per ?? todayISO());
  const [fout, setFout] = useState<string>();
  const bevestig = useMutationWithError({
    mutationFn: () => bevestigVertrek(vertrek.id, per),
    errorMessage: 'De functies beëindigen is niet gelukt',
    invalidateKeys: CHANGED,
  });
  const wijsAf = useMutationWithError({
    mutationFn: () => wijsVertrekAf(vertrek.id),
    errorMessage: 'Afwijzen is niet gelukt',
    invalidateKeys: CHANGED,
  });
  const bezig = bevestig.isPending || wijsAf.isPending;
  const functie = formatFunctie(vertrek.functie);

  const controleer = () => {
    const melding = !per
      ? 'Een datum moet ingevuld zijn.'
      : per > todayISO() ? 'De datum mag niet in de toekomst liggen.' : undefined;
    setFout(melding);
    if (!melding) bevestig.mutate();
  };

  return (
    <Card>
      <nldd-container gap="16">
        <nldd-container gap="4">
          <nldd-title size="display-6"><h3><PersonName id={vertrek.person_id} naam={vertrek.naam} /></h3></nldd-title>
          {functie && <nldd-text size="sm" color="secondary"><p>{functie}</p></nldd-text>}
          <nldd-link href={vertrek.url} target="_blank" size="sm" end-icon="external-link" text={vertrek.kop} />
          <nldd-text size="sm" color="secondary">
            <p>
              {vertrek.per
                ? `Weg per ${formatDateLong(vertrek.per)}, volgens de bron`
                : 'De bron noemt geen datum, vul die zelf in'}
            </p>
          </nldd-text>
        </nldd-container>
        <nldd-list accessible-label={`Dit eindigt voor ${vertrek.naam}`}>
          {watEindigt(vertrek).map((regel) => (
            <nldd-list-item key={regel.naam}>
              <nldd-text-cell {...(regel.detail ? { 'supporting-text': regel.detail } : {})}>
                <DingLink ding={{ soort: 'eenheid', id: regel.id }} naam={regel.naam} size="md" />
              </nldd-text-cell>
            </nldd-list-item>
          ))}
        </nldd-list>
        <nldd-container layout="wrap" gap="12" vertical-alignment="bottom">
          <nldd-container width="200px">
            <Input
              label="Weg per"
              type="date"
              required
              value={per}
              error={fout}
              onChange={(e) => setPer(e.target.value)}
            />
          </nldd-container>
          <NlddButton
            variant="secondary"
            text="Beëindig functies"
            accessibleLabel={`Beëindig functies van ${vertrek.naam}`}
            loading={bevestig.isPending}
            disabled={bezig}
            onClick={controleer}
          />
          <NlddButton
            variant="neutral-transparent"
            text="Klopt niet"
            accessibleLabel={`Vertrek van ${vertrek.naam} klopt niet`}
            disabled={bezig}
            onClick={() => wijsAf.mutate()}
          />
        </nldd-container>
      </nldd-container>
    </Card>
  );
}

/** People who left according to a public source. Nothing changes until someone says so here. */
export function VertrokkenManager() {
  const { data, isLoading, isLoadingError, refetch } = useQuery({ queryKey: KEY, queryFn: getVertrokken });

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError || !data) return <LoadError what="De vertrokken mensen" onRetry={refetch} />;

  return (
    <nldd-container gap="16">
      <nldd-container gap="4">
        <nldd-title size="display-5"><h2>Waarschijnlijk vertrokken</h2></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Een openbare bron meldt dat deze mensen weg zijn, maar hier staan ze nog in hun functie. Beëindigen geeft
            de plaatsing en de leiding een einddatum. Het account en het werk blijven zoals ze zijn.
          </p>
        </nldd-text>
      </nldd-container>
      {data.length === 0 && <EmptyState icon="inbox" title="Niemand om te beoordelen" />}
      {data.map((vertrek) => <VertrekCard key={vertrek.id} vertrek={vertrek} />)}
    </nldd-container>
  );
}
