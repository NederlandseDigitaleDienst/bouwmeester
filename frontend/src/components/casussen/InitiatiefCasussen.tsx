import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { LoadError } from '@/components/common/LoadError';
import { ViewToggle, type ViewToggleOption } from '@/components/common/ViewToggle';
import { useIsCompact, useIsPhone } from '@/hooks/useMediaQuery';
import { usePhoneTitle } from '@/hooks/usePhoneTitle';
import { initiatiefPath } from '@/utils/initiatiefRoutes';
import { useCasussen } from '@/hooks/useCasussen';
import { useInitiatief } from '@/hooks/useInitiatieven';
import { useLeads } from '@/hooks/useLeads';
import { CASUS_START_STAGE } from '@/types';
import { CasusLijst } from './CasusLijst';
import { CasusFunnelBord } from './CasusFunnelBord';
import { CasusOverzicht } from './CasusOverzicht';
import { InitiatiefBacklog } from './InitiatiefBacklog';
import { InitiatiefRegelRitme } from '@/components/initiatieven/InitiatiefRegelRitme';
import { StartCasusModal } from './StartCasusModal';
import { PageToolbar } from '@/components/common/PageToolbar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { activeValue } from '@/utils/activeFilters';
import { Select } from '@/components/common/Select';

type Weergave = 'funnel' | 'casus' | 'backlog' | 'regelritme';
const WEERGAVEN: ViewToggleOption<Weergave>[] = [
  { value: 'funnel', label: 'Funnel' },
  { value: 'casus', label: 'Per casus' },
  { value: 'backlog', label: 'Backlog' },
  { value: 'regelritme', label: 'RegelRitme' },
];

const isWeergave = (v: string | null): v is Weergave => WEERGAVEN.some((w) => w.value === v);

/**
 * Met welke weergave de tab opent, per browser onthouden: wie elke dag in de
 * backlog werkt, hoeft hem niet elke keer te kiezen. De andere twee niet: per
 * casus is leeg zonder keuze, en de uitleg lees je af en toe.
 */
const WEERGAVE_KEY = 'regelreis-weergave';

function bewaardeWeergave(): Weergave {
  try {
    return localStorage.getItem(WEERGAVE_KEY) === 'backlog' ? 'backlog' : 'funnel';
  } catch {
    return 'funnel';
  }
}

function bewaarWeergave(w: Weergave) {
  if (w !== 'funnel' && w !== 'backlog') return;
  try {
    localStorage.setItem(WEERGAVE_KEY, w);
  } catch {
    // geen opslag: dan opent de tab met de funnel
  }
}

/** Filterwaarde voor casussen zonder trekker; geen geldige naam. */
const ZONDER_EIGENAAR = '__zonder__';

/**
 * De tab RegelReis, in vier weergaven. De keuze staat in woorden boven de
 * balk, want elke weergave heeft daar zijn eigen zoeken, filters en knoppen:
 *
 * - Funnel: een bord met de zes (dummy) fases uit het werkproces, in de
 *   opmaak van het leadbord (CasusFunnelBord). Een klik op een casus opent hem
 *   in de andere weergave; slepen zet hem in een andere fase; "Nieuwe casus"
 *   start er een uit een lead die klaarstaat.
 * - Per casus: kies een casus op naam, eventueel eerst gefilterd op
 *   casuseigenaar (de trekker). De casus staat dan inline, met zijn werk in
 *   hetzelfde formaat als de backlog. Geen venster: taakdetail en issue
 *   bewerken openen er al een.
 * - Backlog: de onderzoeksvragen en taken van alle casussen bij elkaar.
 * - RegelRitme: hoe het team met casussen werkt, met de open punten en wensen.
 *
 * Weergave en casus staan in de URL (`?weergave=`, `?casus=`), zodat je een
 * casus kunt delen; de lead linkt zo ook naar zijn casus. Een casus ontstaat
 * altijd uit een lead: via "Casus starten" op die lead, of via "Nieuwe casus"
 * rechtsboven of in een kolom van het bord, die dezelfde regels volgen.
 */
export function InitiatiefCasussen({ initiatiefId }: { initiatiefId: string }) {
  const { data: casussen, isLoading, isError, refetch } = useCasussen(initiatiefId);
  const [searchParams, setSearchParams] = useSearchParams();
  const phone = useIsPhone();
  const compact = useIsCompact();
  const [eigenaar, setEigenaar] = useState('');
  // Het startvenster van de knop rechtsboven; dezelfde leads als het bord.
  const [nieuw, setNieuw] = useState(false);
  const [zoek, setZoek] = useState('');
  // De plek in de kop voor de filters van het werk van de gekozen casus.
  const [filterPlek, setFilterPlek] = useState<HTMLElement | null>(null);
  const { data: startLeads = [] } = useLeads({ initiatief_id: initiatiefId, stage: CASUS_START_STAGE });
  const klaar = useMemo(() => startLeads.filter((l) => !l.casus_id), [startLeads]);
  // Starten vraagt bijdrager of eigenaar; wie alleen kijkt, ziet de knop niet
  // (de backend weigert het ook).
  const { data: initiatief } = useInitiatief(initiatiefId);
  const magStarten = initiatief?.access_level === 'eigenaar' || initiatief?.access_level === 'contributor';

  const gekozen = searchParams.get('casus') ?? '';
  const gevraagd = searchParams.get('weergave');
  // Zonder keuze in de URL: met een casus erin per casus, anders waar je het laatst was.
  const [standaard] = useState(bewaardeWeergave);
  const weergave: Weergave = isWeergave(gevraagd) ? gevraagd : gekozen ? 'casus' : standaard;

  const zet = (volgende: { weergave?: Weergave; casus?: string }) => {
    const p = new URLSearchParams(searchParams);
    if (volgende.weergave) {
      p.set('weergave', volgende.weergave);
      bewaarWeergave(volgende.weergave);
    }
    if (volgende.casus !== undefined) {
      if (volgende.casus) p.set('casus', volgende.casus);
      else p.delete('casus');
    }
    // Op de telefoon is een casus een eigen scherm: de terugknop van het toestel
    // brengt je dan terug naar de lijst of het bord.
    setSearchParams(p, { replace: !(phone && volgende.casus) });
  };

  const lijst = useMemo(() => casussen ?? [], [casussen]);

  // Op de telefoon neemt een geopende casus het hele scherm: zijn naam in de
  // titelbalk, met de weg terug naar de RegelReis.
  const detail = phone && weergave === 'casus' && !!gekozen;
  usePhoneTitle(
    detail ? (lijst.find((c) => c.id === gekozen)?.title ?? 'Casus') : undefined,
    'RegelReis',
    `${initiatiefPath(initiatiefId, 'casussen')}?weergave=casus`,
  );


  const eigenaarOptions = useMemo(() => {
    const namen = new Set<string>();
    let zonder = false;
    for (const c of lijst) {
      if (c.trekker_naam) namen.add(c.trekker_naam);
      else zonder = true;
    }
    return [
      { value: '', label: 'Alle eigenaren' },
      ...[...namen].sort((a, b) => a.localeCompare(b, 'nl')).map((n) => ({ value: n, label: n })),
      ...(zonder ? [{ value: ZONDER_EIGENAAR, label: 'Zonder casuseigenaar' }] : []),
    ];
  }, [lijst]);

  const vanEigenaar = useMemo(
    () =>
      lijst
        .filter((c) => !eigenaar || (eigenaar === ZONDER_EIGENAAR ? !c.trekker_naam : c.trekker_naam === eigenaar))
        .sort((a, b) => a.title.localeCompare(b.title, 'nl')),
    [lijst, eigenaar],
  );

  const casusOptions = useMemo(() => {
    const passend = vanEigenaar.map((c) => ({ value: c.id, label: c.title }));
    // De gekozen casus blijft in de lijst, ook als het filter hem niet meer dekt.
    const huidige = lijst.find((c) => c.id === gekozen);
    if (huidige && !passend.some((o) => o.value === huidige.id)) passend.unshift({ value: huidige.id, label: huidige.title });
    return [{ value: '', label: passend.length ? 'Kies een casus' : 'Geen casussen' }, ...passend];
  }, [lijst, vanEigenaar, gekozen]);

  // Per casus op een breed scherm kies je de casus op naam; anders zoek je.
  const kiestCasus = !phone && weergave === 'casus';
  const zoekterm = zoek.trim().toLowerCase();
  const getoond = kiestCasus || !zoekterm
    ? vanEigenaar
    : vanEigenaar.filter((c) => `${c.title} ${c.organization ?? ''}`.toLowerCase().includes(zoekterm));

  const schakelaar = (
    <ViewToggle
      variant="text"
      value={weergave}
      onChange={(w) => zet({ weergave: w })}
      options={WEERGAVEN}
      accessibleLabel="Weergave van de RegelReis"
    />
  );

  if (weergave === 'backlog' || weergave === 'regelritme') {
    return (
      <nldd-container gap="16" sm-gap="12">
        {schakelaar}
        {weergave === 'backlog' ? (
          <InitiatiefBacklog initiatiefId={initiatiefId} />
        ) : (
          <nldd-container max-width="768px">
            {initiatief && <InitiatiefRegelRitme initiatief={initiatief} />}
          </nldd-container>
        )}
      </nldd-container>
    );
  }

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isError && !casussen) return <LoadError what="De casussen" onRetry={() => void refetch()} />;

  if (detail) return <CasusOverzicht key={gekozen} casusId={gekozen} initiatiefId={initiatiefId} />;

  return (
    <nldd-container gap="16" sm-gap="12">
      {schakelaar}
      <PageToolbar
        {...(kiestCasus ? {
          note: (
            <nldd-container {...(compact ? {} : { width: '240px' })}>
              <Select aria-label="Casus" options={casusOptions} value={gekozen} onChange={(e) => zet({ casus: e.target.value })} />
            </nldd-container>
          ),
        } : { search: { value: zoek, onChange: setZoek, label: 'Zoek in casussen' } })}
        filters={
          <>
            <FilterSelect label="Casuseigenaar" options={eigenaarOptions} value={eigenaar} onChange={setEigenaar} />
            {/* Hier zet het werk van de gekozen casus zijn filters neer
                (Status, Taakeigenaar), op dezelfde regel. */}
            {kiestCasus && !compact && <nldd-container ref={setFilterPlek} layout="wrap" width="fit-content" gap="8" vertical-alignment="center" />}
          </>
        }
        active={activeValue('Casuseigenaar', eigenaar, setEigenaar, eigenaarOptions)}
        found={kiestCasus ? undefined : getoond.length === 1 ? '1 casus' : `${getoond.length} casussen`}
        add={magStarten && { text: 'Nieuwe casus', onClick: () => setNieuw(true) }}
      />

      {weergave === 'funnel' ? (
        <CasusFunnelBord casussen={getoond} initiatiefId={initiatiefId} onOpen={(id) => zet({ weergave: 'casus', casus: id })} />
      ) : phone ? (
        <CasusLijst casussen={getoond} initiatiefId={initiatiefId} onOpen={(id) => zet({ weergave: 'casus', casus: id })} />
      ) : (
        <nldd-container gap="12">
          {gekozen ? (
            <CasusOverzicht key={gekozen} casusId={gekozen} initiatiefId={initiatiefId} filterPlek={filterPlek} />
          ) : (
            <EmptyState
              title="Kies een casus"
              description={lijst.length ? 'Kies hierboven een casus op naam, of filter eerst op casuseigenaar.' : 'Dit initiatief heeft nog geen casussen.'}
            />
          )}
        </nldd-container>
      )}
      <StartCasusModal
        key={nieuw ? 'open' : 'dicht'}
        lead={null}
        kiesUit={klaar}
        open={nieuw}
        onClose={() => setNieuw(false)}
        onStarted={(casus) => {
          if (weergave === 'casus') zet({ casus: casus.id });
        }}
      />
    </nldd-container>
  );
}
