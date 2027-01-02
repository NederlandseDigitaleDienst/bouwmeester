import { useMemo, useState } from 'react';
import { InDelen } from '@/components/common/InDelen';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Lijst } from '@/components/common/LijstRij';
import { LijstLeeg } from '@/components/common/LijstLeeg';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { PageToolbar } from '@/components/common/PageToolbar';
import { ViewToggle } from '@/components/common/ViewToggle';
import { titleOf } from '@/components/common/vorigVenster';
import { EldersWerkzaam } from '@/components/organisatie/EldersWerkzaam';
import { EigenOfAlles } from '@/components/organisatie/EigenOfAlles';
import { PersonDetailModal } from '@/components/people/PersonDetailModal';
import { PersonEditForm } from '@/components/people/PersonEditForm';
import { PersonFace } from '@/components/people/PersonFace';
import { PersonRow } from '@/components/people/PersonRow';
import { WerkgeverVerdeling } from '@/components/people/WerkgeverTag';
import { FotoHerinnering } from '@/components/smoelenboek/FotoHerinnering';
import { PersonDetailContext } from '@/contexts/PersonDetailContext';
import { leaveKolom, useKolom } from '@/hooks/useKolom';
import { useUnderDetails } from '@/hooks/useUnderDetails';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useEigenOrganisaties } from '@/hooks/useEigenOrganisaties';
import { useOrganisatiePersonenRecursive, usePersonenVanEenheden } from '@/hooks/useOrganisatie';
import { usePeople, usePlaatsingen } from '@/hooks/usePeople';
import { usePermissions } from '@/hooks/usePermissions';
import { usePersonFormSubmit } from '@/hooks/usePersonFormSubmit';
import { useSmoelenboek } from '@/hooks/useSmoelenboek';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import type { Person } from '@/types';
import { activeValue } from '@/utils/activeFilters';
import { boekVanIedereen, LEEG_BOEK, mensenUit, metOrganisaties, werkgeversIn, zoekMensen } from '@/utils/mensen';
import { eenheidNaam } from '@/utils/eenheid';

const GEEN_FILTER = { eenheid: '', samenwerking: '', werkgever: '' };

type Weergave = 'gezichten' | 'lijst';
const WEERGAVEN: { value: Weergave; label: string; icon: string }[] = [
  { value: 'gezichten', label: 'Smoelenboek', icon: 'person-text-rectangle' },
  { value: 'lijst', label: 'Lijst', icon: 'bullet-list' },
];

/**
 * The people of the organisation. Who belongs somewhere starts with the
 * organisations they work in or are employed by; "Hele overheid" shows everyone.
 * Both look and filter the same. The eenheid, the view and the open card are in
 * the address.
 */
export function MensenPage() {
  const isPhone = useIsPhone();
  const { hasPermission } = usePermissions();
  const sheet = useUrlSheet();
  const kolom = useKolom();
  const personId = sheet.params.get('person');
  const mayOpen = useUnderDetails(!!personId);
  const gevraagdeEenheid = sheet.params.get('eenheid') ?? '';

  const eigen = useEigenOrganisaties();
  const { heeftKring, kringIds, organisaties } = eigen;
  // An eenheid outside what is mine, chosen in the tree, has its people there.
  const eenheidErbuiten = !eigen.laden && !!gevraagdeEenheid && !eigen.eenheidIds.has(gevraagdeEenheid);
  const alleenEigen = eigen.alleenEigen && !eenheidErbuiten;
  const perEenheid = !alleenEigen && !!gevraagdeEenheid && hasPermission('org:read');

  const smoelenboek = useSmoelenboek(sheet.params.get('kring') ?? undefined, alleenEigen && heeftKring);
  const { groepen, laden: groepenLaden } = usePersonenVanEenheden(alleenEigen ? organisaties.map((o) => o.id).filter((id) => !kringIds.has(id)) : []);
  const vanEenheid = useOrganisatiePersonenRecursive(perEenheid ? gevraagdeEenheid : null);
  const [zoek, setZoek] = useState('');
  const [samenwerking, setSamenwerking] = useState('');
  const [werkgever, setWerkgever] = useState('');

  const eigenBoek = useMemo(
    () => metOrganisaties((alleenEigen && smoelenboek.data) || LEEG_BOEK, groepen),
    [alleenEigen, smoelenboek.data, groepen],
  );
  const eenheidBekend = !alleenEigen || eigenBoek.eenheden.some((e) => e.id === gevraagdeEenheid);
  const eenheid = eenheidBekend ? gevraagdeEenheid : '';
  const filterOp = useMemo(() => ({ eenheid, samenwerking, werkgever }), [eenheid, samenwerking, werkgever]);
  const eigenMensen = useMemo(() => mensenUit(eigenBoek, filterOp), [eigenBoek, filterOp]);
  // Nobody there: the search goes on in the rest by itself.
  const zoektVerder = alleenEigen && !!zoek.trim() && zoekMensen(eigenMensen, zoek).length === 0;
  const overal = !eigen.laden && (!alleenEigen || zoektVerder);
  const iedereen = usePeople({ refetchInterval: 60_000, enabled: overal && !perEenheid });
  const plaatsingen = usePlaatsingen(overal);

  const allen = useMemo(() => boekVanIedereen(iedereen.data ?? [], plaatsingen.data ?? []), [iedereen.data, plaatsingen.data]);
  const boek = useMemo(() => {
    if (alleenEigen && !zoektVerder) return eigenBoek;
    return perEenheid ? metOrganisaties(LEEG_BOEK, vanEenheid.data ? [vanEenheid.data] : []) : allen;
  }, [alleenEigen, zoektVerder, eigenBoek, perEenheid, vanEenheid.data, allen]);
  const mensen = useMemo(
    () => (boek === eigenBoek ? eigenMensen : mensenUit(boek, zoektVerder ? GEEN_FILTER : filterOp)),
    [boek, eigenBoek, eigenMensen, zoektVerder, filterOp],
  );
  const getoond = useMemo(() => zoekMensen(mensen, zoek), [mensen, zoek]);
  const bronnen = eigen.laden
    ? []
    : alleenEigen && !zoektVerder
      ? heeftKring ? [smoelenboek] : []
      : [perEenheid ? vanEenheid : iedereen, plaatsingen];
  const wacht = eigen.laden || bronnen.some((b) => !b.data) || (alleenEigen && !heeftKring && groepenLaden);
  const mislukt = bronnen.find((b) => b.isLoadingError);

  // All of government fills the same filters from everyone who is placed.
  const keuzes = alleenEigen ? eigenBoek : allen;
  const setEenheid = (id: string) => sheet.replace({ eenheid: id || null });

  const gekozen = sheet.params.get('weergave');
  const weergave: Weergave = gekozen === 'lijst' || gekozen === 'gezichten' ? gekozen : heeftKring ? 'gezichten' : 'lijst';

  // Beside the list another person takes the place of this one, over it they are a step further.
  const openPersonDetail = (id: string) =>
    kolom ? leaveKolom(() => sheet.replace({ person: id })) : sheet.push('person', id);
  const closePersonDetail = () => sheet.close('person');

  const [showForm, setShowForm] = useState(false);
  // Only an agent that was just made: its key is shown once, in the form.
  const [createdAgent, setCreatedAgent] = useState<(Person & { api_key?: string | null }) | null>(null);
  const closeForm = () => {
    setShowForm(false);
    setCreatedAgent(null);
  };
  const { handleSubmit, isPending } = usePersonFormSubmit(closeForm, (person) => {
    if (person.api_key && person.is_agent) setCreatedAgent(person);
  });

  const eenheden = keuzes.eenheden.some((e) => e.id === eenheid) || !vanEenheid.data ? keuzes.eenheden : [...keuzes.eenheden, vanEenheid.data.eenheid];
  const eenheidOptions = [{ value: '', label: 'Alle eenheden' }, ...eenheden.map((e) => ({ value: e.id, label: eenheidNaam(e.naam, e.onderdeel_van) }))];
  const samenwerkingOptions = [
    { value: '', label: 'Alle samenwerkingen' },
    ...keuzes.samenwerkingsverbanden.map((s) => ({ value: s.id, label: s.naam })),
  ];
  const werkgeverOptions = [{ value: '', label: 'Alle werkgevers' }, ...werkgeversIn(alleenEigen ? eigenBoek : boek).map((w) => ({ value: w.id, label: w.kort }))];
  const kringOptions = alleenEigen ? (smoelenboek.data?.kringen ?? []).map((k) => ({ value: k.slug, label: k.naam })) : [];
  const kiesKring = (slug: string) => {
    // The other filters name parts of the previous circle.
    setSamenwerking('');
    setWerkgever('');
    sheet.replace({ kring: slug, eenheid: null });
  };

  const active = zoektVerder ? [] : [
    ...activeValue('Werkt bij', eenheid, setEenheid, eenheidOptions),
    ...activeValue('In dienst bij', werkgever, setWerkgever, werkgeverOptions),
    ...activeValue('Werkt aan', samenwerking, setSamenwerking, samenwerkingOptions),
  ];
  const filters = (
    <>
      {kringOptions.length > 1 && <FilterSelect label="Groep" value={smoelenboek.data?.kring?.slug ?? ''} onChange={kiesKring} options={kringOptions} />}
      <FilterSelect label="Werkt bij" value={eenheid} onChange={setEenheid} options={eenheidOptions} />
      {(werkgeverOptions.length > 2 || werkgever) && (
        <FilterSelect label="In dienst bij" value={werkgever} onChange={setWerkgever} options={werkgeverOptions} />
      )}
      {samenwerkingOptions.length > 1 && (
        <FilterSelect label="Werkt aan" width="184px" value={samenwerking} onChange={setSamenwerking} options={samenwerkingOptions} />
      )}
    </>
  );

  return (
    <PersonDetailContext.Provider value={{ openPersonDetail, personDetailId: personId, closePersonDetail, personEntries: [] }}>
      <nldd-container gap={isPhone ? '12' : '24'}>
        <PageToolbar
          search={{ value: zoek, onChange: setZoek, label: 'Zoek op naam of functie' }}
          filters={filters}
          active={active}
          found={getoond.length === 1 ? '1 persoon' : `${getoond.length} personen`}
          view={
            <ViewToggle value={weergave} onChange={(w) => sheet.replace({ weergave: w })} options={WEERGAVEN} />
          }
          add={hasPermission('people:create') && { text: 'Nieuwe persoon', onClick: () => setShowForm(true) }}
        />

        {eigen.heeftEigen && !eenheidErbuiten && <EigenOfAlles verder={zoektVerder && getoond.length > 0} />}

        {heeftKring && <FotoHerinnering />}

        {!wacht && <WerkgeverVerdeling mensen={getoond.filter((m) => !m.person.is_agent).map((m) => ({ id: m.person.id, werkgevers: m.werkgevers }))} />}

        {mislukt ? (
          <LoadError what="De mensen" onRetry={mislukt.refetch} />
        ) : wacht ? (
          <LoadingSpinner padding="48" />
        ) : getoond.length === 0 ? (
          <LijstLeeg wat="mensen" icon="users" gefilterd={!!zoek.trim() || active.length > 0} />
        ) : weergave === 'lijst' ? (
          <Lijst rijen={getoond} wat="personen" label="Mensen">
            {({ person, functie, regels, werkgevers }) => (
              <PersonRow key={person.id} person={{ ...person, functie: null, functietitel: functie, dienstverband: null }} details={regels} werkgevers={werkgevers} huidig={person.id === personId} />
            )}
          </Lijst>
        ) : (
          <InDelen rows={getoond} wat="personen">
            {(shown) => (
              <nldd-container layout="grid" column-count={2} sm-column-count={2} md-column-count={4} lg-column-count={kolom && personId ? 4 : 6} gap="16">
                {shown.map((mens) => (
                  <PersonFace key={mens.person.id} mens={mens} compact={isPhone} huidig={mens.person.id === personId} />
                ))}
              </nldd-container>
            )}
          </InDelen>
        )}

        {gevraagdeEenheid && !zoek.trim() && <EldersWerkzaam eenheidId={gevraagdeEenheid} hier={new Set(mensen.map((m) => m.person.id))} />}
      </nldd-container>

      <PersonDetailModal
        personId={personId}
        open={kolom ? !!personId : mayOpen}
        onClose={closePersonDetail}
        inAdres={{
          kolom,
          terugNaar: sheet.from ? titleOf(sheet.from) ?? undefined : undefined,
          onTerug: () => sheet.back('person'),
        }}
      />

      <PersonEditForm
        open={showForm}
        onClose={closeForm}
        onSubmit={handleSubmit}
        isLoading={isPending}
        editData={createdAgent}
        createdApiKey={createdAgent?.api_key ?? null}
      />
    </PersonDetailContext.Provider>
  );
}
