import { Fragment, useMemo, useState } from 'react';
import { errorDetail } from '@/api/client';
import type { OrgPlaatNaam } from '@/api/orgplaten';
import { LoadError } from '@/components/common/LoadError';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { usePeople } from '@/hooks/usePeople';
import { useKoppelOrgplaatNamen, useOrgplaatNamen } from '@/hooks/useOrgplaten';

/** Link each name on the plates to a person, so the name comes from Bouwmeester. */
export function OrgPlaatKoppelen() {
  const { data: namen = [], isLoading, isLoadingError, refetch } = useOrgplaatNamen();
  const { data: people = [] } = usePeople();
  const koppel = useKoppelOrgplaatNamen();
  const [kiezen, setKiezen] = useState<string | null>(null);
  const [fout, setFout] = useState('');
  const [melding, setMelding] = useState<{ tekst: string; terug?: Record<string, string | null> } | null>(null);

  const options = useMemo(() => people.map((p) => ({ value: p.id, label: p.naam })), [people]);
  const open = namen.filter((n) => !n.person_id);
  const enkelVoorstel = open.filter((n) => n.zeker);

  const bewaar = async (koppelingen: Record<string, string | null>, tekst: string, isTerug = false) => {
    setFout('');
    setMelding(null);
    // What it was, for the way back.
    const terug = Object.fromEntries(
      Object.keys(koppelingen).map((id) => [id, namen.find((n) => n.node_id === id)?.person_id ?? null]),
    );
    try {
      await koppel.mutateAsync(koppelingen);
      setKiezen(null);
      setMelding({ tekst, terug: isTerug ? undefined : terug });
    } catch (e) {
      setFout(errorDetail(e) || 'Koppelen is niet gelukt.');
    }
  };

  const neemAllesOver = () =>
    bewaar(
      Object.fromEntries(enkelVoorstel.map((n) => [n.node_id, n.suggesties[0].person_id])),
      enkelVoorstel.length === 1 ? '1 naam gekoppeld.' : `${enkelVoorstel.length} namen gekoppeld.`,
    );

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError) return <LoadError what="De namen" onRetry={refetch} />;
  if (namen.length === 0) return null;

  return (
    <nldd-card>
      <nldd-container gap="12" padding="24" sm-padding="16">
        <nldd-title size="display-5"><h3>Namen koppelen</h3></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>Een gekoppelde naam komt uit Bouwmeester. Kiest iemand voor alleen de rol, dan verdwijnt de naam van de plaat.</p>
        </nldd-text>
        <nldd-text size="sm">
          <p>{open.length === 0
            ? `Alle ${namen.length} namen zijn gekoppeld.`
            : `${open.length} van de ${namen.length} namen zijn nog niet gekoppeld.`}</p>
        </nldd-text>
        {enkelVoorstel.length > 0 && (
          <nldd-container layout="row">
            <NlddButton
              text={enkelVoorstel.length === 1 ? 'Neem 1 zeker voorstel over' : `Neem ${enkelVoorstel.length} zekere voorstellen over`}
              variant="primary"
              size="sm"
              disabled={koppel.isPending}
              onClick={neemAllesOver}
            />
          </nldd-container>
        )}
        {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
        {melding && (
          <nldd-banner variant="success" size="sm" text={melding.tekst}>
            {melding.terug && (
              <NlddButton
                slot="actions"
                text="Maak ongedaan"
                variant="secondary"
                size="sm"
                disabled={koppel.isPending}
                onClick={() => bewaar(melding.terug!, 'Ongedaan gemaakt.', true)}
              />
            )}
          </nldd-banner>
        )}
        <nldd-container gap="8">
          {namen.map((n, i) => (
            <Fragment key={n.node_id}>
              {i > 0 && <nldd-divider />}
              <NaamRij
                naam={n}
                kiezen={kiezen === n.node_id}
                bezig={koppel.isPending}
                options={options}
                onKies={() => setKiezen(kiezen === n.node_id ? null : n.node_id)}
                onKoppel={(personId, personNaam) =>
                  bewaar({ [n.node_id]: personId }, personId ? `${n.label} is ${personNaam}.` : `${n.label} is ontkoppeld.`)
                }
              />
            </Fragment>
          ))}
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}

function NaamRij({
  naam,
  kiezen,
  bezig,
  options,
  onKies,
  onKoppel,
}: {
  naam: OrgPlaatNaam;
  kiezen: boolean;
  bezig: boolean;
  options: { value: string; label: string }[];
  onKies: () => void;
  onKoppel: (personId: string | null, personNaam: string) => void;
}) {
  const voorstel = !naam.person_id && naam.suggesties.length === 1 ? naam.suggesties[0] : null;
  const status = naam.person_naam
    ? `Gekoppeld aan ${naam.person_naam}`
    : voorstel
      ? naam.zeker
        ? `Voorstel: ${voorstel.naam}`
        : `Misschien ${voorstel.naam}, alleen de voornaam klopt`
      : naam.suggesties.length > 1
        ? `${naam.suggesties.length} mensen met deze voornaam`
        : 'Niet gekoppeld';

  return (
    <nldd-container gap="8">
      <nldd-container layout="wrap" gap="8" vertical-alignment="center">
        <nldd-container grow width="200px" gap="4">
          <nldd-text size="sm" weight="medium"><p>{naam.label}</p></nldd-text>
          <nldd-text size="xs" color="secondary">
            <p>{[naam.rol?.replace(/\s+/g, ' '), status, `${naam.platen.length} ${naam.platen.length === 1 ? 'plaat' : 'platen'}`]
              .filter(Boolean)
              .join(' · ')}</p>
          </nldd-text>
        </nldd-container>
        <nldd-container layout="row" width="fit-content" gap="8" vertical-alignment="center">
        {voorstel && (
          <NlddButton text="Overnemen" variant="secondary" size="sm" disabled={bezig} onClick={() => onKoppel(voorstel.person_id, voorstel.naam)} />
        )}
        <NlddButton text={kiezen ? 'Sluit' : 'Kies persoon'} variant="secondary" size="sm" onClick={onKies} />
        {naam.person_id && (
          <NlddButton text="Ontkoppelen" variant="secondary" size="sm" disabled={bezig} onClick={() => onKoppel(null, '')} />
        )}
        </nldd-container>
      </nldd-container>
      {kiezen && (
        <>
          {naam.suggesties.length > 1 && (
            <nldd-container layout="wrap" gap="8">
              {naam.suggesties.map((s) => (
                <NlddButton key={s.person_id} text={s.naam} variant="secondary" size="sm" disabled={bezig} onClick={() => onKoppel(s.person_id, s.naam)} />
              ))}
            </nldd-container>
          )}
          <CreatableSelect
            label={`Persoon voor ${naam.label}`}
            value={naam.person_id ?? ''}
            options={options}
            placeholder="Zoek een persoon"
            onChange={(id) => {
              if (id) onKoppel(id, options.find((o) => o.value === id)?.label ?? '');
            }}
          />
        </>
      )}
    </nldd-container>
  );
}
