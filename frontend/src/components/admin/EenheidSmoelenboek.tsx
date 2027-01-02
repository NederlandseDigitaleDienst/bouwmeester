import { useMemo, useState } from 'react';
import { errorDetail } from '@/api/client';
import type { KringBeheer } from '@/api/smoelenboek';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useToast } from '@/contexts/ToastContext';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useSamenwerkingsverbanden } from '@/hooks/useSamenwerkingsverbanden';
import { useKringBeheer, useKringen } from '@/hooks/useSmoelenboek';
import type { OrganisatieEenheid } from '@/types';
import { eenheidOptie } from '@/utils/eenheid';
import { smoelenboekVan, toSlug } from './smoelenboek';

interface Participant {
  key: string;
  naam: string;
  detail: string;
  remove: () => void;
}

/** Who shares one smoelenboek. Seen from an eenheid, that one cannot take itself out: it turns the smoelenboek off. */
export function SmoelenboekInstellen({ kring, eenheidId }: { kring: KringBeheer; eenheidId?: string }) {
  const beheer = useKringBeheer();
  const { showError } = useToast();
  const { data: eenheden = [] } = useOrganisatieFlat();
  const { data: svbs = [] } = useSamenwerkingsverbanden();
  const [ending, setEnding] = useState(false);
  const onError = (e: unknown) => showError(errorDetail(e) || 'Wijzigen is niet gelukt.');

  const participants: Participant[] = [
    ...kring.eenheden
      .filter((e) => e.organisatie_eenheid_id !== eenheidId)
      .map((e) => ({
        key: `eenheid:${e.organisatie_eenheid_id}`,
        naam: e.naam,
        detail: e.met_subeenheden ? 'Met alles eronder' : 'Zonder wat eronder zit',
        remove: () => beheer.removeEenheid.mutate({ id: kring.id, eenheidId: e.organisatie_eenheid_id }, { onError }),
      })),
    ...kring.samenwerkingsverbanden.map((s) => ({
      key: `svb:${s.samenwerkingsverband_id}`,
      naam: s.naam,
      detail: 'Samenwerkingsverband',
      remove: () => beheer.removeSvb.mutate({ id: kring.id, svbId: s.samenwerkingsverband_id }, { onError }),
    })),
  ];

  const options = useMemo(() => {
    const taken = new Set([
      ...kring.eenheden.map((e) => e.organisatie_eenheid_id),
      ...kring.samenwerkingsverbanden.map((s) => s.samenwerkingsverband_id),
    ]);
    return [
      ...eenheden.map((e) => ({ ...eenheidOptie(e), value: `eenheid:${e.id}`, id: e.id })),
      ...svbs.map((s) => ({ value: `svb:${s.id}`, label: s.naam, description: 'Samenwerkingsverband', id: s.id })),
    ].filter((o) => !taken.has(o.id));
  }, [eenheden, svbs, kring]);

  const add = (value: string) => {
    const [kind, id] = value.split(':');
    if (kind === 'eenheid') beheer.addEenheid.mutate({ id: kring.id, eenheidId: id }, { onError });
    else if (id) beheer.addSvb.mutate({ id: kring.id, svbId: id }, { onError });
  };

  return (
    <nldd-container gap="16">
      <nldd-text>
        <p>
          {eenheidId
            ? 'Staat aan. Iedereen in deze eenheid en de teams eronder ziet elkaar in het smoelenboek.'
            : 'Iedereen die hieronder meedoet, ziet elkaar in het smoelenboek.'}
        </p>
      </nldd-text>
      <nldd-container gap="8">
        <nldd-text size="sm" weight="medium"><p>{eenheidId ? 'Doen ook mee' : 'Doen mee'}</p></nldd-text>
        <nldd-list type="form" appearance="box-base" accessible-label={`Doen mee in het smoelenboek ${kring.naam}`}>
          {participants.map((p) => (
            <nldd-list-item key={p.key}>
              <nldd-text-cell text={p.naam} supporting-text={p.detail} />
              <nldd-cell width="fit-content">
                <NlddIconButton
                  icon="close"
                  accessibleLabel={`${p.naam} uit het smoelenboek halen`}
                  variant="neutral-transparent"
                  onClick={p.remove}
                />
              </nldd-cell>
            </nldd-list-item>
          ))}
          <nldd-inline-dialog slot="empty" text="Niemand anders" />
        </nldd-list>
        <CreatableSelect
          key={participants.length}
          value=""
          onChange={(value) => value && add(value)}
          options={options}
          placeholder="Eenheid of verband toevoegen"
          emptyMessage="Niets gevonden"
          aria-label="Eenheid of verband toevoegen"
        />
      </nldd-container>
      <nldd-container layout="row">
        <NlddButton text="Smoelenboek uitzetten" variant="critical-transparent" size="sm" onClick={() => setEnding(true)} />
      </nldd-container>
      <ConfirmDialog
        open={ending}
        onClose={() => setEnding(false)}
        onConfirm={() => beheer.remove.mutate(kring.id, { onError, onSettled: () => setEnding(false) })}
        title={`Smoelenboek ${kring.naam} uitzetten?`}
        confirmLabel="Zet uit"
        cancelLabel="Laat aan"
        variant="danger"
        loading={beheer.remove.isPending}
      >
        Het smoelenboek verdwijnt voor iedereen die meedoet, en niemand ziet hier nog foto's. Zet je het later weer aan, dan moet iedereen opnieuw toestemming geven voor de foto.
      </ConfirmDialog>
    </nldd-container>
  );
}

/** The smoelenboek as a setting of an eenheid: off, on, or taking part through one above it. */
export function EenheidSmoelenboek({ eenheid }: { eenheid: OrganisatieEenheid }) {
  const { data: kringen, isLoading, isLoadingError, refetch } = useKringen();
  const { data: eenheden = [] } = useOrganisatieFlat();
  const beheer = useKringBeheer();
  const [fout, setFout] = useState('');

  if (isLoading) return <LoadingSpinner padding="16" />;
  if (isLoadingError || !kringen) return <LoadError what="Het smoelenboek" singular onRetry={refetch} />;

  const { own, above } = smoelenboekVan(eenheid, eenheden, kringen);

  const turnOn = async () => {
    setFout('');
    try {
      const kring = await beheer.create.mutateAsync({ naam: eenheid.naam, slug: toSlug(eenheid.naam) });
      try {
        await beheer.addEenheid.mutateAsync({ id: kring.id, eenheidId: eenheid.id });
      } catch (e) {
        // Without the eenheid it is a smoelenboek of nobody, and its name would be taken at the next try.
        await beheer.remove.mutateAsync(kring.id).catch(() => undefined);
        throw e;
      }
    } catch (e) {
      setFout(errorDetail(e) || 'Aanzetten is niet gelukt.');
    }
  };

  return (
    <nldd-container gap="24">
      {own.map((kring) => <SmoelenboekInstellen key={kring.id} kring={kring} eenheidId={eenheid.id} />)}
      {above.map(({ kring, via }) => (
        <nldd-text key={kring.id}>
          <p>{`Doet mee in het smoelenboek ${kring.naam}, via ${via}. Wijzig het daar.`}</p>
        </nldd-text>
      ))}
      {own.length === 0 && above.length === 0 && (
        <nldd-container gap="12">
          <nldd-text>
            <p>
              Staat uit. Zet je het aan, dan ziet iedereen in deze eenheid en de teams eronder elkaar met naam, functie en
              team. Een foto plaatst iemand zelf, met eigen toestemming.
            </p>
          </nldd-text>
          <nldd-container layout="row">
            <NlddButton
              text="Zet smoelenboek aan"
              variant="secondary"
              loading={beheer.create.isPending || beheer.addEenheid.isPending}
              onClick={turnOn}
            />
          </nldd-container>
        </nldd-container>
      )}
      {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
    </nldd-container>
  );
}
