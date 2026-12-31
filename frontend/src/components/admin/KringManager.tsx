import { useMemo, useState } from 'react';
import { errorDetail } from '@/api/client';
import { LoadError } from '@/components/common/LoadError';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Input } from '@/components/common/Input';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useSamenwerkingsverbanden } from '@/hooks/useSamenwerkingsverbanden';
import { useKringBeheer, useKringen } from '@/hooks/useSmoelenboek';
import type { KringBeheer } from '@/api/smoelenboek';
import { OrgPlaatBeheer } from '@/components/admin/OrgPlaatBeheer';
import { useFormCheck } from '@/hooks/useFormCheck';

/**
 * Circles: the units and samenwerkingsverbanden whose people see each other's
 * photos, the smoelenboek and the trimmed org view.
 */
export function KringManager() {
  const { data: kringen = [], isLoading, isLoadingError, refetch } = useKringen();
  const beheer = useKringBeheer();
  const [naam, setNaam] = useState('');
  const [slug, setSlug] = useState('');
  const [nieuw, setNieuw] = useState(false);
  const [fout, setFout] = useState('');

  const sluit = () => {
    setNieuw(false);
    setNaam('');
    setSlug('');
    setFout('');
  };

  const { errors, check } = useFormCheck(
    {
      naam: !naam.trim() && 'Een naam moet ingevuld zijn.',
      slug: !slug.trim() && 'Een korte naam moet ingevuld zijn.',
    },
    nieuw,
  );

  const maak = async () => {
    if (!check()) return;
    setFout('');
    try {
      await beheer.create.mutateAsync({ naam: naam.trim(), slug: slug.trim() });
      sluit();
    } catch (e) {
      setFout(errorDetail(e) || 'Aanmaken is niet gelukt.');
    }
  };

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError) return <LoadError what="De kringen" onRetry={refetch} />;

  return (
    <nldd-container gap="24">
      <nldd-text size="sm" color="secondary">
        <p>Wie in een kring zit, ziet het smoelenboek en de foto's van de andere leden.</p>
      </nldd-text>

      <nldd-container layout="row">
        <NlddButton text="Nieuwe kring" startIcon="plus" onClick={() => setNieuw(true)} />
      </nldd-container>

      <Modal
        form
        dismissText="Annuleer"
        open={nieuw}
        onClose={sluit}
        title="Nieuwe kring"
        placement="right"
        size="sm"
        footer={
          <FormModalFooter
            onSubmit={maak}
            submitLabel="Kring maken"
            isLoading={beheer.create.isPending}
          />
        }
      >
        <nldd-container gap="16">
          <Input label="Naam" required value={naam} onChange={(e) => setNaam(e.target.value)} error={errors.naam} />
          <Input
            label="Korte naam in de URL"
            required
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase())}
            placeholder="bijv. nldd"
            error={errors.slug}
          />
          {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
        </nldd-container>
      </Modal>

      {kringen.length === 0 ? (
        <EmptyState icon="person-text-rectangle" title="Nog geen kringen" />
      ) : (
        kringen.map((k) => <KringKaart key={k.id} kring={k} />)
      )}

      <OrgPlaatBeheer />
    </nldd-container>
  );
}

function KringKaart({ kring }: { kring: KringBeheer }) {
  const beheer = useKringBeheer();
  const { data: eenheden = [] } = useOrganisatieFlat();
  const { data: svbs = [] } = useSamenwerkingsverbanden();
  const [eenheid, setEenheid] = useState('');
  const [svb, setSvb] = useState('');
  const [weg, setWeg] = useState(false);

  const eenheidOpties = useMemo(() => {
    const al = new Set(kring.eenheden.map((e) => e.organisatie_eenheid_id));
    return eenheden.filter((e) => !al.has(e.id)).map((e) => ({ value: e.id, label: e.naam }));
  }, [eenheden, kring.eenheden]);
  const svbOpties = useMemo(() => {
    const al = new Set(kring.samenwerkingsverbanden.map((s) => s.samenwerkingsverband_id));
    return svbs.filter((s) => !al.has(s.id)).map((s) => ({ value: s.id, label: s.naam }));
  }, [svbs, kring.samenwerkingsverbanden]);

  return (
    <nldd-card>
      <nldd-container gap="16" padding="24" sm-padding="16">
        <nldd-container layout="row" gap="8" vertical-alignment="center">
          <nldd-container grow width="0" gap="2">
            <nldd-title size="display-5"><h3>{kring.naam}</h3></nldd-title>
            <nldd-text size="xs" color="secondary"><p>{kring.slug}</p></nldd-text>
          </nldd-container>
          <NlddButton
            text="Verwijderen"
            variant="critical-transparent"
            size="sm"
            startIcon="trash"
            onClick={() => setWeg(true)}
          />
        </nldd-container>

        <nldd-container gap="8">
          <nldd-title size="display-6"><h4>Eenheden (met alles eronder)</h4></nldd-title>
          <nldd-list type="form" appearance="box-tinted" accessible-label={`Eenheden in ${kring.naam}`}>
            {kring.eenheden.map((e) => (
              <nldd-list-item key={e.organisatie_eenheid_id}>
                <nldd-text-cell text={e.naam} />
                <nldd-cell width="fit-content">
                  <NlddIconButton
                    icon="close"
                    accessibleLabel={`${e.naam} uit de kring halen`}
                    variant="neutral-transparent"
                    onClick={() => beheer.removeEenheid.mutate({ id: kring.id, eenheidId: e.organisatie_eenheid_id })}
                  />
                </nldd-cell>
              </nldd-list-item>
            ))}
            <nldd-inline-dialog slot="empty" text="Nog geen eenheden" />
          </nldd-list>
          <nldd-container max-width="320px">
            <CreatableSelect
              label="Eenheid toevoegen"
              value={eenheid}
              options={eenheidOpties}
              placeholder="Zoek een eenheid"
              onChange={(id) => {
                setEenheid('');
                if (id) beheer.addEenheid.mutate({ id: kring.id, eenheidId: id });
              }}
            />
          </nldd-container>
        </nldd-container>

        <nldd-container gap="8">
          <nldd-title size="display-6"><h4>Samenwerkingsverbanden</h4></nldd-title>
          <nldd-list type="form" appearance="box-tinted" accessible-label={`Samenwerkingsverbanden in ${kring.naam}`}>
            {kring.samenwerkingsverbanden.map((s) => (
              <nldd-list-item key={s.samenwerkingsverband_id}>
                <nldd-text-cell text={s.naam} />
                <nldd-cell width="fit-content">
                  <NlddIconButton
                    icon="close"
                    accessibleLabel={`${s.naam} uit de kring halen`}
                    variant="neutral-transparent"
                    onClick={() => beheer.removeSvb.mutate({ id: kring.id, svbId: s.samenwerkingsverband_id })}
                  />
                </nldd-cell>
              </nldd-list-item>
            ))}
            <nldd-inline-dialog slot="empty" text="Nog geen samenwerkingsverbanden" />
          </nldd-list>
          <nldd-container max-width="320px">
            <CreatableSelect
              label="Samenwerkingsverband toevoegen"
              value={svb}
              options={svbOpties}
              placeholder="Zoek een samenwerkingsverband"
              onChange={(id) => {
                setSvb('');
                if (id) beheer.addSvb.mutate({ id: kring.id, svbId: id });
              }}
            />
          </nldd-container>
        </nldd-container>
      </nldd-container>
      <ConfirmDialog
        open={weg}
        onClose={() => setWeg(false)}
        onConfirm={() => beheer.remove.mutate(kring.id, { onSettled: () => setWeg(false) })}
        title={`Kring ${kring.naam} verwijderen?`}
        confirmLabel="Verwijder kring"
        cancelLabel="Behoud kring"
        variant="danger"
        loading={beheer.remove.isPending}
      >
        Het smoelenboek van deze kring verdwijnt en niemand ziet via deze kring nog foto's. Maak je de kring opnieuw, dan moet iedereen opnieuw toestemming geven.
      </ConfirmDialog>
    </nldd-card>
  );
}
