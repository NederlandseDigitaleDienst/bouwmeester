import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fotoUrl, type SmoelenboekPersoon } from '@/api/smoelenboek';
import { useSmoelenboek } from '@/hooks/useSmoelenboek';
import { LoadError } from '@/components/common/LoadError';
import { EmptyState } from '@/components/common/EmptyState';
import { Input } from '@/components/common/Input';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { ListTopBar } from '@/components/mobile/ListTopBar';
import { useNlddEvent } from '@/components/nldd/events';
import { useLastValue } from '@/hooks/useLastValue';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { DIENSTVERBAND_LABELS, formatFunctie } from '@/types';

/** What the card shows as function, so searching matches what people read. */
const functieVan = (p: SmoelenboekPersoon) => p.plaatsingen[0]?.functietitel || formatFunctie(p.functie) || '';

/**
 * The people of the viewer's circle, as a grid of faces. Only circle members
 * reach this page; photos show where their owner consented, initials
 * elsewhere.
 */
export function SmoelenboekPage() {
  const isPhone = useIsPhone();
  const sheet = useUrlSheet();
  const [params, setParams] = useSearchParams();
  const kringSlug = params.get('kring') ?? undefined;
  const { data, isLoading, isLoadingError, refetch } = useSmoelenboek(kringSlug);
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

  const gekozen = isPhone ? data?.personen.find((p) => p.id === params.get('persoon')) : undefined;
  const getoond = useLastValue(gekozen);

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError) return <LoadError what="Het smoelenboek" singular onRetry={refetch} />;
  if (!data?.kring) {
    return (
      <EmptyState
        icon="person-text-rectangle"
        title="Geen smoelenboek"
        description="Je hoort nog niet bij een kring. Dat gebeurt vanzelf zodra je in een team van een kring geplaatst bent."
      />
    );
  }

  // Beside each other every field has its own width; in the sheet on a phone
  // they fill it.
  const breedte = (width: string) => (isPhone ? {} : { width });
  const kringFilter = data.kringen.length > 1 && (
    <Select
      label="Kring"
      compact
      {...breedte('192px')}
      value={data.kring.slug}
      onChange={(e) => {
        // The other filters name parts of the previous kring.
        setEenheid('');
        setSamenwerking('');
        setWerkgever('');
        setParams({ kring: e.target.value });
      }}
      options={data.kringen.map((k) => ({ value: k.slug, label: k.naam }))}
    />
  );
  const filters = (
    <>
      <Select
        label="Eenheid"
        compact
        {...breedte('256px')}
        value={eenheid}
        onChange={(e) => setEenheid(e.target.value)}
        options={[{ value: '', label: 'Alle eenheden' }, ...data.eenheden.map((e) => ({ value: e.id, label: e.naam }))]}
      />
      {data.samenwerkingsverbanden.length > 0 && (
        <Select
          label="Werkt aan"
          compact
          {...breedte('224px')}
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
          {...breedte('192px')}
          value={werkgever}
          onChange={(e) => setWerkgever(e.target.value)}
          options={[{ value: '', label: 'Alle werkgevers' }, ...werkgevers.map((w) => ({ value: w, label: w }))]}
        />
      )}
    </>
  );

  return (
    <nldd-container gap={isPhone ? '12' : '24'}>
      {isPhone ? (
        <ListTopBar
          search={zoek}
          onSearch={setZoek}
          placeholder="Zoek op naam of functie"
          activeFilters={[eenheid, samenwerking, werkgever].filter(Boolean).length}
          filters={
            <>
              {kringFilter}
              {filters}
            </>
          }
        />
      ) : (
        <nldd-container layout="wrap" gap="12" vertical-alignment="bottom">
          {kringFilter}
          <nldd-container width="256px">
            <Input label="Zoeken" value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Naam of functie" />
          </nldd-container>
          {filters}
        </nldd-container>
      )}

      <nldd-text size="sm" color="secondary">
        <p>{personen.length === 1 ? '1 persoon' : `${personen.length} personen`} in {data.kring.naam}</p>
      </nldd-text>

      {personen.length === 0 ? (
        <EmptyState icon="magnifier" title="Niemand gevonden" description="Pas de filters aan." />
      ) : (
        <nldd-container layout="grid" column-count={2} sm-column-count={2} md-column-count={4} lg-column-count={6} gap="16">
          {personen.map((p) => (
            <Gezicht
              key={p.id}
              persoon={p}
              eenheidNamen={eenheidNamen}
              svbNamen={svbNamen}
              onOpen={isPhone ? () => sheet.push('persoon', p.id) : undefined}
            />
          ))}
        </nldd-container>
      )}

      {isPhone && (
        <Modal
          open={!!gekozen}
          onClose={() => sheet.close('persoon')}
          title={getoond?.naam ?? ''}
          placement="right"
        >
          {getoond && <Profiel persoon={getoond} eenheidNamen={eenheidNamen} svbNamen={svbNamen} />}
        </Modal>
      )}
    </nldd-container>
  );
}

interface PersoonProps {
  persoon: SmoelenboekPersoon;
  eenheidNamen: Map<string, string>;
  svbNamen: Map<string, string>;
}

/** Where someone is placed, what they work on and who employs them, as text. */
function gegevensVan({ persoon, eenheidNamen, svbNamen }: PersoonProps) {
  const plaatsing = persoon.plaatsingen[0];
  return {
    waar: plaatsing ? eenheidNamen.get(plaatsing.eenheid_id) : undefined,
    dienst:
      plaatsing && plaatsing.dienstverband !== 'in_dienst'
        ? DIENSTVERBAND_LABELS[plaatsing.dienstverband] ?? plaatsing.dienstverband
        : persoon.werkgever,
    werktAan: persoon.samenwerkingsverbanden.flatMap((s) => svbNamen.get(s.id) ?? []),
  };
}

function Foto({ persoon, size }: { persoon: SmoelenboekPersoon; size: '80' | '96' }) {
  return (
    <nldd-avatar
      size={size}
      name={persoon.naam}
      decorative
      {...(persoon.foto_versie ? { src: fotoUrl(persoon.id, persoon.foto_versie) } : {})}
    />
  );
}

/** What does not fit on the card of a phone: the whole entry, in a sheet. */
function Profiel(props: PersoonProps) {
  const { waar, dienst, werktAan } = gegevensVan(props);
  const functie = functieVan(props.persoon);
  const rijen = [
    { label: 'Eenheid', waarde: waar },
    { label: 'Werkt aan', waarde: werktAan.join(', ') },
    { label: 'Werkgever of dienstverband', waarde: dienst },
  ].filter((r) => r.waarde);
  return (
    <nldd-container gap="16">
      <nldd-container gap="12" horizontal-alignment="center">
        <Foto persoon={props.persoon} size="96" />
        {functie && <nldd-text horizontal-alignment="center"><p>{functie}</p></nldd-text>}
      </nldd-container>
      {rijen.length > 0 && (
        <nldd-list accessible-label={`Gegevens van ${props.persoon.naam}`}>
          {rijen.map((r) => (
            <nldd-list-item key={r.label}>
              <nldd-text-cell overline={r.label} text={r.waarde ?? ''} />
            </nldd-list-item>
          ))}
        </nldd-list>
      )}
    </nldd-container>
  );
}

function Gezicht({ onOpen, ...props }: PersoonProps & { onOpen?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onOpen);
  const { persoon } = props;
  const { waar, dienst, werktAan } = gegevensVan(props);
  return (
    <nldd-card ref={ref} {...(onOpen ? { button: true, 'accessible-label': persoon.naam } : {})}>
      <nldd-container gap="8" padding="16" horizontal-alignment="center">
        <Foto persoon={persoon} size="80" />
        <nldd-text size="sm" weight="bold" horizontal-alignment="center"><p>{persoon.naam}</p></nldd-text>
        {functieVan(persoon) && (
          <nldd-text size="xs" horizontal-alignment="center"><p>{functieVan(persoon)}</p></nldd-text>
        )}
        {waar && <nldd-text size="xs" color="secondary" horizontal-alignment="center"><p>{waar}</p></nldd-text>}
        {/* On a phone the rest is one tap away; on the card it made a column of one word per line. */}
        {!onOpen && werktAan.length > 0 && (
          <nldd-text size="xs" color="secondary" horizontal-alignment="center"><p>{werktAan.join(', ')}</p></nldd-text>
        )}
        {!onOpen && dienst && (
          <nldd-text size="xs" color="secondary" horizontal-alignment="center"><p>{dienst}</p></nldd-text>
        )}
      </nldd-container>
    </nldd-card>
  );
}
