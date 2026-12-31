import { useMemo, useState } from 'react';
import { errorDetail } from '@/api/client';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { EmptyState } from '@/components/common/EmptyState';
import { Input } from '@/components/common/Input';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useSamenwerkingsverbanden } from '@/hooks/useSamenwerkingsverbanden';
import { useKringBeheer, useKringen } from '@/hooks/useSmoelenboek';
import type { KringBeheer } from '@/api/smoelenboek';
import { OrgPlaatBeheer } from '@/components/admin/OrgPlaatBeheer';

/**
 * Circles: the units and samenwerkingsverbanden whose people see each other's
 * photos, the smoelenboek and the trimmed org view.
 */
export function KringManager() {
  const { data: kringen = [], isLoading } = useKringen();
  const beheer = useKringBeheer();
  const [naam, setNaam] = useState('');
  const [slug, setSlug] = useState('');
  const [fout, setFout] = useState('');

  const maak = async () => {
    setFout('');
    try {
      await beheer.create.mutateAsync({ naam: naam.trim(), slug: slug.trim() });
      setNaam('');
      setSlug('');
    } catch (e) {
      setFout(errorDetail(e) || 'Aanmaken is niet gelukt.');
    }
  };

  if (isLoading) return <LoadingSpinner />;

  return (
    <nldd-container gap="24">
      <nldd-text size="sm" color="secondary">
        <p>Wie in een kring zit, ziet het smoelenboek en de foto's van de andere leden.</p>
      </nldd-text>

      <nldd-container layout="wrap" gap="12" vertical-alignment="bottom">
        <nldd-container width="256px">
          <Input label="Naam" value={naam} onChange={(e) => setNaam(e.target.value)} />
        </nldd-container>
        <nldd-container width="192px">
          <Input
            label="Korte naam in de URL"
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase())}
            placeholder="bijv. nldd"
          />
        </nldd-container>
        <NlddButton
          text="Kring maken"
          startIcon="plus"
          variant="primary"
          disabled={!naam.trim() || !slug.trim() || beheer.create.isPending}
          loading={beheer.create.isPending}
          onClick={maak}
        />
      </nldd-container>
      {fout && <nldd-banner variant="critical" size="sm" text={fout} />}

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
      <nldd-container gap="16" padding="24">
        <nldd-container layout="row" gap="8" vertical-alignment="center">
          <nldd-container gap="2">
            <nldd-title size="display-5"><h3>{kring.naam}</h3></nldd-title>
            <nldd-text size="xs" color="secondary">{kring.slug}</nldd-text>
          </nldd-container>
          <nldd-spacer size="flexible" direction="horizontal" />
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
          {kring.eenheden.map((e) => (
            <nldd-container key={e.organisatie_eenheid_id} layout="row" gap="8" vertical-alignment="center">
              <nldd-text size="sm">{e.naam}</nldd-text>
              <NlddIconButton
                icon="close"
                accessibleLabel={`${e.naam} uit de kring halen`}
                variant="neutral-transparent"
                size="sm"
                onClick={() => beheer.removeEenheid.mutate({ id: kring.id, eenheidId: e.organisatie_eenheid_id })}
              />
            </nldd-container>
          ))}
          <nldd-container width="320px">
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
          {kring.samenwerkingsverbanden.map((s) => (
            <nldd-container key={s.samenwerkingsverband_id} layout="row" gap="8" vertical-alignment="center">
              <nldd-text size="sm">{s.naam}</nldd-text>
              <NlddIconButton
                icon="close"
                accessibleLabel={`${s.naam} uit de kring halen`}
                variant="neutral-transparent"
                size="sm"
                onClick={() => beheer.removeSvb.mutate({ id: kring.id, svbId: s.samenwerkingsverband_id })}
              />
            </nldd-container>
          ))}
          <nldd-container width="320px">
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
        confirmLabel="Verwijderen"
        variant="danger"
        loading={beheer.remove.isPending}
      >
        Het smoelenboek van deze kring verdwijnt en niemand ziet via deze kring nog foto's. Maak je de kring opnieuw, dan moet iedereen opnieuw toestemming geven.
      </ConfirmDialog>
    </nldd-card>
  );
}
