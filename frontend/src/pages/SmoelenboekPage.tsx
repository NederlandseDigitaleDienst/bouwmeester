import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fotoUrl, type SmoelenboekPersoon } from '@/api/smoelenboek';
import { useSmoelenboek } from '@/hooks/useSmoelenboek';
import { EmptyState } from '@/components/common/EmptyState';
import { Input } from '@/components/common/Input';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Select } from '@/components/common/Select';
import { DIENSTVERBAND_LABELS, formatFunctie } from '@/types';

/** What the card shows as function, so searching matches what people read. */
const functieVan = (p: SmoelenboekPersoon) => p.plaatsingen[0]?.functietitel || formatFunctie(p.functie) || '';

/**
 * The people of the viewer's circle, as a grid of faces. Only circle members
 * reach this page; photos show where their owner consented, initials
 * elsewhere.
 */
export function SmoelenboekPage() {
  const [params, setParams] = useSearchParams();
  const kringSlug = params.get('kring') ?? undefined;
  const { data, isLoading } = useSmoelenboek(kringSlug);
  const [zoek, setZoek] = useState('');
  const [eenheid, setEenheid] = useState('');
  const [samenwerking, setSamenwerking] = useState('');
  const [werkgever, setWerkgever] = useState('');

  const eenheidNamen = useMemo(
    () => new Map((data?.eenheden ?? []).map((e) => [e.id, e.naam])),
    [data?.eenheden],
  );
  const svbNamen = useMemo(
    () => new Map((data?.samenwerkingsverbanden ?? []).map((s) => [s.id, s.naam])),
    [data?.samenwerkingsverbanden],
  );

  // A unit filter includes everything below it, like the org tree does.
  const onderEenheid = useMemo(() => {
    if (!eenheid || !data) return null;
    const ids = new Set([eenheid]);
    let groeit = true;
    while (groeit) {
      groeit = false;
      for (const e of data.eenheden) {
        if (e.parent_id && ids.has(e.parent_id) && !ids.has(e.id)) {
          ids.add(e.id);
          groeit = true;
        }
      }
    }
    return ids;
  }, [eenheid, data]);

  const werkgevers = useMemo(
    () => [...new Set((data?.personen ?? []).map((p) => p.werkgever).filter(Boolean) as string[])].sort(),
    [data?.personen],
  );

  const personen = useMemo(() => {
    const q = zoek.trim().toLowerCase();
    return (data?.personen ?? []).filter((p) => {
      if (q && !p.naam.toLowerCase().includes(q) && !functieVan(p).toLowerCase().includes(q)) return false;
      if (onderEenheid && !p.plaatsingen.some((pl) => onderEenheid.has(pl.eenheid_id))) return false;
      if (samenwerking && !p.samenwerkingsverbanden.some((s) => s.id === samenwerking)) return false;
      if (werkgever && p.werkgever !== werkgever) return false;
      return true;
    });
  }, [data?.personen, zoek, onderEenheid, samenwerking, werkgever]);

  if (isLoading) return <LoadingSpinner />;
  if (!data?.kring) {
    return (
      <EmptyState
        icon="person-text-rectangle"
        title="Geen smoelenboek"
        description="Je hoort nog niet bij een kring. Dat gebeurt vanzelf zodra je in een team van een kring geplaatst bent."
      />
    );
  }

  return (
    <nldd-container gap="24">
      <nldd-container layout="wrap" gap="12" vertical-alignment="bottom">
        {data.kringen.length > 1 && (
          <Select
            label="Kring"
            compact
            width="192px"
            value={data.kring.slug}
            onChange={(e) => setParams({ kring: e.target.value })}
            options={data.kringen.map((k) => ({ value: k.slug, label: k.naam }))}
          />
        )}
        <nldd-container width="256px">
          <Input label="Zoeken" value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Naam of functie" />
        </nldd-container>
        <Select
          label="Eenheid"
          compact
          width="256px"
          value={eenheid}
          onChange={(e) => setEenheid(e.target.value)}
          options={[{ value: '', label: 'Alle eenheden' }, ...data.eenheden.map((e) => ({ value: e.id, label: e.naam }))]}
        />
        {data.samenwerkingsverbanden.length > 0 && (
          <Select
            label="Werkt aan"
            compact
            width="224px"
            value={samenwerking}
            onChange={(e) => setSamenwerking(e.target.value)}
            options={[
              { value: '', label: 'Alles' },
              ...data.samenwerkingsverbanden.map((s) => ({ value: s.id, label: s.naam })),
            ]}
          />
        )}
        {werkgevers.length > 1 && (
          <Select
            label="Werkgever"
            compact
            width="192px"
            value={werkgever}
            onChange={(e) => setWerkgever(e.target.value)}
            options={[{ value: '', label: 'Alle werkgevers' }, ...werkgevers.map((w) => ({ value: w, label: w }))]}
          />
        )}
      </nldd-container>

      <nldd-text size="sm" color="secondary">
        {personen.length === 1 ? '1 persoon' : `${personen.length} personen`} in {data.kring.naam}
      </nldd-text>

      {personen.length === 0 ? (
        <EmptyState icon="magnifier" title="Niemand gevonden" description="Pas de filters aan." />
      ) : (
        <nldd-container layout="grid" column-count={2} sm-column-count={2} md-column-count={4} lg-column-count={6} gap="16">
          {personen.map((p) => (
            <Gezicht key={p.id} persoon={p} eenheidNamen={eenheidNamen} svbNamen={svbNamen} />
          ))}
        </nldd-container>
      )}
    </nldd-container>
  );
}

function Gezicht({
  persoon,
  eenheidNamen,
  svbNamen,
}: {
  persoon: SmoelenboekPersoon;
  eenheidNamen: Map<string, string>;
  svbNamen: Map<string, string>;
}) {
  const plaatsing = persoon.plaatsingen[0];
  const waar = plaatsing ? eenheidNamen.get(plaatsing.eenheid_id) : undefined;
  const dienst = plaatsing && plaatsing.dienstverband !== 'in_dienst'
    ? DIENSTVERBAND_LABELS[plaatsing.dienstverband] ?? plaatsing.dienstverband
    : persoon.werkgever;
  const werktAan = persoon.samenwerkingsverbanden
    .map((s) => svbNamen.get(s.id))
    .filter(Boolean)
    .join(', ');
  return (
    <nldd-card>
      <nldd-container gap="8" padding="16" horizontal-alignment="center">
        <nldd-avatar
          size="80"
          name={persoon.naam}
          decorative
          {...(persoon.foto_versie ? { src: fotoUrl(persoon.id, persoon.foto_versie) } : {})}
        />
        <nldd-text size="sm" weight="bold" horizontal-alignment="center">{persoon.naam}</nldd-text>
        {functieVan(persoon) && (
          <nldd-text size="xs" horizontal-alignment="center">{functieVan(persoon)}</nldd-text>
        )}
        {waar && <nldd-text size="xs" color="secondary" horizontal-alignment="center">{waar}</nldd-text>}
        {werktAan && <nldd-text size="xs" color="secondary" horizontal-alignment="center">{werktAan}</nldd-text>}
        {dienst && <nldd-text size="xs" color="secondary" horizontal-alignment="center">{dienst}</nldd-text>}
      </nldd-container>
    </nldd-card>
  );
}
