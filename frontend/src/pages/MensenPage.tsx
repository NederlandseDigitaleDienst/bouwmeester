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
import { FotoHerinnering } from '@/components/smoelenboek/FotoHerinnering';
import { PersonDetailContext } from '@/contexts/PersonDetailContext';
import { leaveKolom, useKolom } from '@/hooks/useKolom';
import { useUnderDetails } from '@/hooks/useUnderDetails';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useMijnOrganisaties, useOrganisatiePersonenRecursive, usePersonenVanEenheden } from '@/hooks/useOrganisatie';
import { usePeople } from '@/hooks/usePeople';
import { usePermissions } from '@/hooks/usePermissions';
import { usePersonFormSubmit } from '@/hooks/usePersonFormSubmit';
import { useMijnKringen, useSmoelenboek } from '@/hooks/useSmoelenboek';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { useUIStore } from '@/store/ui';
import type { Person } from '@/types';
import { activeValue } from '@/utils/activeFilters';
import { everyoneIn, mensenVanKring, mensVanPersoon, metOrganisaties, zoekMensen } from '@/utils/mensen';

type Weergave = 'gezichten' | 'lijst';
const WEERGAVEN: { value: Weergave; label: string; icon: string }[] = [
  { value: 'gezichten', label: 'Smoelenboek', icon: 'person-text-rectangle' },
  { value: 'lijst', label: 'Lijst', icon: 'bullet-list' },
];

/**
 * The people of the organisation. Who works in a circle starts with that and
 * with the other organisations they belong to, as faces; "Hele overheid" shows everyone, as a list. The eenheid, the view and
 * the open card are in the address.
 */
export function MensenPage() {
  const isPhone = useIsPhone();
  const { hasPermission } = usePermissions();
  const { heleOverheid } = useUIStore();
  const sheet = useUrlSheet();
  const kolom = useKolom();
  const personId = sheet.params.get('person');
  const mayOpen = useUnderDetails(!!personId);
  const gevraagdeEenheid = sheet.params.get('eenheid') ?? '';

  const { data: kringen = [], isLoading: kringenLaden } = useMijnKringen();
  const heeftKring = kringen.length > 0;
  const { data: mijnOrganisaties = [], isLoading: organisatiesLaden } = useMijnOrganisaties();
  const organisaties = hasPermission('org:read') ? mijnOrganisaties.filter((o) => o.geheel) : [];
  // An eenheid outside what is mine, chosen in the tree, has its people there.
  const inKringen = [...kringen, ...organisaties].some((k) => k.eenheid_ids.includes(gevraagdeEenheid));
  const eenheidErbuiten = !kringenLaden && !organisatiesLaden && !!gevraagdeEenheid && !inKringen;
  const metKring = heeftKring && !heleOverheid && !eenheidErbuiten;
  const perEenheid = !metKring && !!gevraagdeEenheid && hasPermission('org:read');

  const smoelenboek = useSmoelenboek(sheet.params.get('kring') ?? undefined, metKring);
  const inKring = new Set(kringen.flatMap((k) => k.eenheid_ids));
  const groepen = usePersonenVanEenheden(metKring ? organisaties.map((o) => o.id).filter((id) => !inKring.has(id)) : []);
  const boek = useMemo(
    () => (metKring && smoelenboek.data ? metOrganisaties(smoelenboek.data, groepen) : undefined),
    [metKring, smoelenboek.data, groepen],
  );
  const vanEenheid = useOrganisatiePersonenRecursive(perEenheid ? gevraagdeEenheid : null);
  const [zoek, setZoek] = useState('');
  const [samenwerking, setSamenwerking] = useState('');
  const [werkgever, setWerkgever] = useState('');
  const kring = boek;
  const eenheid = metKring ? (kring?.eenheden.some((e) => e.id === gevraagdeEenheid) ? gevraagdeEenheid : '') : gevraagdeEenheid;
  const setEenheid = (id: string) => sheet.replace({ eenheid: id || null });

  const eigen = useMemo(
    () => (boek ? mensenVanKring(boek, { eenheid, samenwerking, werkgever }) : []),
    [boek, eenheid, samenwerking, werkgever],
  );
  // Nobody there: the search goes on in the rest by itself.
  const zoektVerder = !!boek && !!zoek.trim() && zoekMensen(eigen, zoek).length === 0;
  const iedereen = usePeople({ refetchInterval: 60_000, enabled: !kringenLaden && !perEenheid && (!metKring || zoektVerder) });
  const bron = metKring && !zoektVerder ? smoelenboek : perEenheid ? vanEenheid : iedereen;

  const mensen = useMemo(() => {
    if (metKring && !zoektVerder) return eigen;
    if (perEenheid) return vanEenheid.data ? [...everyoneIn(vanEenheid.data).values()].map(mensVanPersoon) : [];
    return (iedereen.data ?? []).map(mensVanPersoon);
  }, [metKring, zoektVerder, eigen, perEenheid, vanEenheid.data, iedereen.data]);
  const getoond = useMemo(() => zoekMensen(mensen, zoek), [mensen, zoek]);

  const gekozen = sheet.params.get('weergave');
  const weergave: Weergave = gekozen === 'lijst' || gekozen === 'gezichten' ? gekozen : metKring ? 'gezichten' : 'lijst';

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

  const eenheidOptions = [{ value: '', label: 'Alle eenheden' }, ...(kring?.eenheden ?? []).map((e) => ({ value: e.id, label: e.naam }))];
  const samenwerkingOptions = [
    { value: '', label: 'Alle samenwerkingen' },
    ...(kring?.samenwerkingsverbanden ?? []).map((s) => ({ value: s.id, label: s.naam })),
  ];
  const werkgeverOptions = [
    { value: '', label: 'Alle werkgevers' },
    ...[...new Set((kring?.personen ?? []).flatMap((p) => p.werkgever ?? []))].sort().map((w) => ({ value: w, label: w })),
  ];
  const kringOptions = (kring?.kringen ?? []).map((k) => ({ value: k.slug, label: k.naam }));
  const kiesKring = (slug: string) => {
    // The other filters name parts of the previous circle.
    setSamenwerking('');
    setWerkgever('');
    sheet.replace({ kring: slug, eenheid: null });
  };

  const active = [
    ...(kring
      ? [
          ...activeValue('Eenheid', eenheid, setEenheid, eenheidOptions),
          ...activeValue('Werkt aan', samenwerking, setSamenwerking, samenwerkingOptions),
          ...activeValue('Werkgever', werkgever, setWerkgever, werkgeverOptions),
        ]
      : []),
    ...(perEenheid && vanEenheid.data ? [{ text: `Eenheid: ${vanEenheid.data.eenheid.naam}`, onClear: () => setEenheid('') }] : []),
  ];
  const filters = kring && (
    <>
      {kringOptions.length > 1 && <FilterSelect label="Groep" value={kring?.kring?.slug ?? ''} onChange={kiesKring} options={kringOptions} />}
      <FilterSelect label="Eenheid" value={eenheid} onChange={setEenheid} options={eenheidOptions} />
      {samenwerkingOptions.length > 1 && (
        <FilterSelect label="Werkt aan" width="184px" value={samenwerking} onChange={setSamenwerking} options={samenwerkingOptions} />
      )}
      {werkgeverOptions.length > 2 && (
        <FilterSelect label="Werkgever" value={werkgever} onChange={setWerkgever} options={werkgeverOptions} />
      )}
    </>
  );

  return (
    <PersonDetailContext.Provider value={{ openPersonDetail, personDetailId: personId, closePersonDetail, personEntries: [] }}>
      <nldd-container gap={isPhone ? '12' : '24'}>
        <PageToolbar
          search={{ value: zoek, onChange: setZoek, label: metKring ? 'Zoek op naam of functie' : 'Zoek in mensen' }}
          filters={filters || undefined}
          active={active}
          found={getoond.length === 1 ? '1 persoon' : `${getoond.length} personen`}
          view={
            <ViewToggle value={weergave} onChange={(w) => sheet.replace({ weergave: w })} options={WEERGAVEN} />
          }
          add={hasPermission('people:create') && { text: 'Nieuwe persoon', onClick: () => setShowForm(true) }}
        />

        {heeftKring && !eenheidErbuiten && <EigenOfAlles verder={zoektVerder && getoond.length > 0} />}

        {heeftKring && <FotoHerinnering />}

        {bron.isLoadingError ? (
          <LoadError what="De mensen" onRetry={bron.refetch} />
        ) : !bron.data ? (
          <LoadingSpinner padding="48" />
        ) : getoond.length === 0 ? (
          <LijstLeeg wat="mensen" icon="users" gefilterd={!!zoek.trim() || active.length > 0} />
        ) : weergave === 'lijst' ? (
          <Lijst rijen={getoond} wat="personen" label="Mensen">
            {({ person, functie, regels }) => (
              <PersonRow key={person.id} person={{ ...person, functie: null, functietitel: functie }} details={regels} huidig={person.id === personId} />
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
