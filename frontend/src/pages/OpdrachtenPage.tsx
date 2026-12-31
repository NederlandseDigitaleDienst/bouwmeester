import { usePhoneAction } from '@/hooks/usePhoneAction';
import { useCallback, useRef, useState, useMemo, useEffect, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useOpdrachten, useMatchOpdrachtContactsBulk } from '@/hooks/useOpdrachten';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { usePeople } from '@/hooks/usePeople';
import { useNodes } from '@/hooks/useNodes';
import { useTriggerFccSync, useFccBegrotingsjaar, useFccSchema, useLastFccSync } from '@/hooks/useFcc';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { useOpdrachtCreate } from '@/contexts/OpdrachtCreateContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePermissions } from '@/hooks/usePermissions';
import { LoadError } from '@/components/common/LoadError';
import { MultiSelect } from '@/components/common/MultiSelect';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import type { SelectOption } from '@/components/common/CreatableSelect';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useDebounce } from '@/hooks/useDebounce';
import {
  OPDRACHT_TYPE_LABELS,
  OPDRACHT_STATUS_LABELS,
  OPDRACHT_STATUS_COLORS,
  OPDRACHT_TYPE_COLORS,
  FCC_TRAFFIC_LIGHT_FIELDS,
  NodeType,
  type FccTrafficLight,
  type Opdracht,
  type OpdrachtFilters,
  OpdrachtType,
  OpdrachtStatus,
} from '@/types';
import { Badge } from '@/components/common/Badge';
import { calculateUtilization, formatCurrency, formatCurrencyCompact, formatPercentage } from '@/utils/format';
import { timeAgo } from '@/utils/dates';
import { ActionMenu } from '@/components/nldd/ActionMenu';
import { PageToolbar } from '@/components/common/PageToolbar';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { FilterPanel } from '@/components/common/FilterPanel';
import { ChoiceGroup, FilterGroup } from '@/components/common/FilterOptions';
import { opdrachtTotalen } from '@/utils/bedragen';
import { FccAansluitingModal } from '@/components/opdrachten/FccAansluitingModal';
import { begrotingsjaarOptions } from '@/utils/begrotingsjaren';

const MY_OPDRACHTEN_SENTINEL = '__me__';

/** The opdrachten search field: `nldd-search-field` with its `input` event bridged to React. */
function OpdrachtenSearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return (
    <nldd-search-field
      ref={ref}
      value={value}
      placeholder="Zoek opdrachten..."
      accessible-label="Zoek opdrachten"
    />
  );
}

const TYPE_OPTIONS: MultiSelectOption[] = Object.entries(OPDRACHT_TYPE_LABELS).map(
  ([value, label]) => ({ value, label }),
);

const STATUS_OPTIONS: MultiSelectOption[] = Object.entries(OPDRACHT_STATUS_LABELS).map(
  ([value, label]) => ({ value, label }),
);

const FCC_LICHT: Record<FccTrafficLight, 'success' | 'warning' | 'critical'> = {
  green: 'success',
  orange: 'warning',
  red: 'critical',
};

/** De FCC-stoplichten: een stip per onderdeel, met de betekenis als tooltip. */
function FccTrafficLights({ opdracht }: { opdracht: Opdracht }) {
  if (!opdracht.fcc_raw_data) return null;
  return (
    <nldd-container layout="row" width="fit-content" gap="2" title="FCC stoplichten">
      {FCC_TRAFFIC_LIGHT_FIELDS.map(({ key, label }) => {
        const val = (opdracht.fcc_raw_data as Record<string, unknown>)?.[key] as string | undefined;
        return val ? (
          <nldd-tag
            key={key}
            size="sm"
            variant="icon"
            icon="circle-filled-extra-small"
            color={FCC_LICHT[val as FccTrafficLight] ?? 'neutral'}
            accessible-label={`${label}: ${val}`}
            title={`${label}: ${val}`}
          />
        ) : null;
      })}
    </nldd-container>
  );
}

/** A right-aligned column would otherwise touch the left-aligned one after it. */
function LaatsteBedrag({ children }: { children: string }) {
  return (
    <nldd-cell width="full">
      <nldd-container padding-right="16">
        <nldd-text horizontal-alignment="right"><p>{children}</p></nldd-text>
      </nldd-container>
    </nldd-cell>
  );
}

/** One opdracht row in the desktop table; the title opens it. */
function OpdrachtRow({ opdracht: o, onOpen }: { opdracht: Opdracht; onOpen: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', useCallback(() => onOpen(), [onOpen]));

  return (
    <nldd-table-row>
      <nldd-cell width="full">
        <nldd-text weight="bold">
          <p><nldd-button ref={ref} text={o.titel} appearance="neutral-transparent" size="inherit" /></p>
        </nldd-text>
      </nldd-cell>
      <nldd-cell width="full">
        <Badge color={OPDRACHT_TYPE_COLORS[o.type as OpdrachtType] || 'coolgray'}>
          {OPDRACHT_TYPE_LABELS[o.type as OpdrachtType] || o.type}
        </Badge>
      </nldd-cell>
      <nldd-text-cell text={String(o.begrotingsjaar)} />
      <nldd-text-cell text={o.opdrachtnemer?.afkorting || o.opdrachtnemer?.naam || '-'} />
      <nldd-text-cell text={o.instrument?.title || '-'} />
      <nldd-text-cell text={formatCurrency(o.budget)} horizontal-alignment="right" />
      <LaatsteBedrag>{formatCurrency(o.gerealiseerd)}</LaatsteBedrag>
      <nldd-cell width="full">
        <nldd-container layout="row" gap="6" vertical-alignment="center">
          <Badge color={OPDRACHT_STATUS_COLORS[o.status as OpdrachtStatus] || 'coolgray'}>
            {OPDRACHT_STATUS_LABELS[o.status as OpdrachtStatus] || o.status}
          </Badge>
          <FccTrafficLights opdracht={o} />
        </nldd-container>
      </nldd-cell>
    </nldd-table-row>
  );
}

/** The desktop table: its columns, with rows or what stands in for them. */
function OpdrachtenTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nldd-table
      columns="minmax(160px,1.6fr) 108px 64px minmax(120px,1fr) minmax(120px,1fr) 144px 152px minmax(132px,1fr)"
      accessible-label={label}
    >
      <nldd-table-row slot="header">
        <nldd-text-cell text="Titel" />
        <nldd-text-cell text="Type" />
        <nldd-text-cell text="Jaar" />
        <nldd-text-cell text="Opdrachtnemer" />
        <nldd-text-cell text="Instrument" />
        <nldd-text-cell text="Budget" horizontal-alignment="right" />
        <LaatsteBedrag>Gerealiseerd</LaatsteBedrag>
        <nldd-text-cell text="Status" />
      </nldd-table-row>
      {children}
    </nldd-table>
  );
}

/** One opdracht in the phone list: a row that opens it. */
function OpdrachtListItem({ opdracht: o, onOpen }: { opdracht: Opdracht; onOpen: () => void }) {
  const meta = [
    OPDRACHT_TYPE_LABELS[o.type as OpdrachtType] || o.type,
    o.begrotingsjaar,
    o.opdrachtnemer?.afkorting || o.opdrachtnemer?.naam,
    o.budget == null ? undefined : formatCurrency(o.budget),
  ].filter(Boolean);
  return (
    <NlddListItemButton onClick={onOpen}>
      <nldd-text-cell text={o.titel} supporting-text={meta.join(' · ')} />
      <nldd-spacer-cell size="8" />
      <nldd-cell width="fit-content">
        <Badge color={OPDRACHT_STATUS_COLORS[o.status as OpdrachtStatus] || 'coolgray'}>
          {OPDRACHT_STATUS_LABELS[o.status as OpdrachtStatus] || o.status}
        </Badge>
      </nldd-cell>
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell size="20" icon="chevron-right" />
    </NlddListItemButton>
  );
}

/** One figure of the summary; on a phone four of them share one card. */
function SummaryFigure({ label, value }: { label: string; value: string }) {
  return (
    <nldd-container gap="4">
      <nldd-text size="sm" color="secondary"><p>{label}</p></nldd-text>
      <nldd-text size="lg" weight="bold"><p>{value}</p></nldd-text>
    </nldd-container>
  );
}

export function OpdrachtenPage() {
  const { openOpdrachtDetail } = useOpdrachtDetail();
  const { openOpdrachtCreate } = useOpdrachtCreate();
  const { currentPerson } = useCurrentPerson();
  const { hasPermission } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();

  // API-level filters (sent to backend), seeded from URL params
  const [apiFilters, setApiFilters] = useState<OpdrachtFilters>(() => {
    const initial: OpdrachtFilters = {};
    const v = searchParams.get('verantwoordelijke_id');
    if (v) initial.verantwoordelijke_id = v;
    const i = searchParams.get('instrument_id');
    if (i) initial.instrument_id = i;
    return initial;
  });

  // Keep URL params in sync with apiFilters
  useEffect(() => {
    const params = new URLSearchParams();
    if (apiFilters.verantwoordelijke_id) params.set('verantwoordelijke_id', apiFilters.verantwoordelijke_id);
    if (apiFilters.instrument_id) params.set('instrument_id', apiFilters.instrument_id);
    // Only on a change: replacing the entry drops what else it keeps (`useDetailStack`).
    if (params.toString() === searchParams.toString()) return;
    setSearchParams(params, { replace: true });
  }, [searchParams, apiFilters.verantwoordelijke_id, apiFilters.instrument_id, setSearchParams]);

  // Client-side filters
  const [searchInput, setSearchInput] = useState('');
  const searchQuery = useDebounce(searchInput, 200);
  const [typeFilter, setTypeFilter] = useState<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<string>>(new Set());

  const fccSync = useTriggerFccSync();
  const { data: fccSchema } = useFccSchema(hasPermission('fcc:sync'));
  const fccEnabled = Object.keys(fccSchema?.entity_sets ?? {}).length > 0;
  const { data: lastSync } = useLastFccSync(hasPermission('fcc:sync'));
  const { data: fccJaar } = useFccBegrotingsjaar();
  const [aansluitingOpen, setAansluitingOpen] = useState(false);
  const magFccSync = fccEnabled && hasPermission('fcc:sync');
  const bulkMatch = useMatchOpdrachtContactsBulk();
  const jaar = apiFilters.begrotingsjaar;
  const { data: gevonden = [], isLoading, isLoadingError, refetch } = useOpdrachten(
    jaar ? { ...apiFilters, doorlopend: true } : apiFilters,
  );
  const { data: alleEenheden = [] } = useOrganisatieFlat();
  // Externe organisaties zijn nu OrganisatieEenheid-rijen die niet behoren tot
  // de interne hiërarchie of synthetische groepen.
  const externeOrgs = useMemo(
    () =>
      alleEenheden.filter(
        (e) =>
          e.bron !== 'synthetisch' &&
          !['ministerie', 'directoraat_generaal', 'directie', 'afdeling', 'cluster', 'bureau', 'team'].includes(e.type),
      ),
    [alleEenheden],
  );
  const { data: people = [] } = usePeople();
  const { data: instrumenten = [] } = useNodes(NodeType.INSTRUMENT, undefined, 500);

  // From the unfiltered list: a chosen year or person must not take the other
  // years out of the filter. The page opens with this same query.
  const { data: alleOpdrachten = [] } = useOpdrachten({});
  const currentYear = new Date().getFullYear();
  const yearOptions: SelectOption[] = useMemo(
    () =>
      begrotingsjaarOptions(alleOpdrachten.map((o) => o.begrotingsjaar), currentYear)
        .map((y) => ({ value: String(y), label: String(y) })),
    [alleOpdrachten, currentYear],
  );

  // Derive opdrachtnemer options from externe organisaties
  const opdrachtnemerOptions: SelectOption[] = useMemo(
    () =>
      externeOrgs.map((o) => ({
        value: o.id,
        label: o.afkorting || o.naam,
      })),
    [externeOrgs],
  );

  // Verantwoordelijke options from people, with "Mijn opdrachten" at top
  const verantwoordelijkeOptions: SelectOption[] = useMemo(
    () => [
      ...(currentPerson
        ? [{ value: MY_OPDRACHTEN_SENTINEL, label: `Mijn opdrachten (${currentPerson.naam})` }]
        : []),
      ...people.map((p) => ({ value: p.id, label: p.naam })),
    ],
    [people, currentPerson],
  );

  // Instrument options from nodes
  const instrumentOptions: SelectOption[] = useMemo(
    () => instrumenten.map((n) => ({ value: n.id, label: n.title })),
    [instrumenten],
  );

  // Client-side filtering
  const gefilterd = useMemo(() => {
    let result = gevonden;

    // Search filter
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (o) =>
          o.titel.toLowerCase().includes(q) ||
          o.opdrachtnemer?.naam?.toLowerCase().includes(q) ||
          o.opdrachtnemer?.afkorting?.toLowerCase().includes(q),
      );
    }

    // Type filter (client-side multi-select)
    if (typeFilter.size > 0) {
      result = result.filter((o) => typeFilter.has(o.type));
    }

    // Status filter (client-side multi-select)
    if (statusFilter.size > 0) {
      result = result.filter((o) => statusFilter.has(o.status));
    }

    return result;
  }, [gevonden, searchQuery, typeFilter, statusFilter]);

  // What still runs from an earlier year has its amounts in that year, so it
  // gets a group of its own and stays out of the figures.
  const inJaar = (o: Opdracht) => !jaar || o.begrotingsjaar === jaar;
  const filteredOpdrachten = gefilterd.filter(inJaar);
  const doorlopend = gefilterd.filter((o) => !inJaar(o));

  // Whether any search, dropdown or client-side filter is narrowing the set,
  // so the empty state can say "no matches" rather than "nothing here at all".
  const activeFilterCount = [
    typeFilter.size > 0,
    statusFilter.size > 0,
    !!apiFilters.begrotingsjaar,
    !!apiFilters.opdrachtnemer_eenheid_id,
    !!apiFilters.verantwoordelijke_id,
    !!apiFilters.instrument_id,
  ].filter(Boolean).length;
  const hasActiveFilter = !!searchQuery || activeFilterCount > 0;

  // An empty year says why it is empty, unless something else narrows the list too.
  const leeg = jaar && !searchQuery && activeFilterCount === 1
    ? {
        text: `Nog geen opdrachten met begrotingsjaar ${jaar}`,
        uitleg: fccJaar && jaar > fccJaar.fcc_jaar
          ? `De bedragen in FCC gaan nog over ${fccJaar.fcc_jaar}. Zodra FCC op ${jaar} staat, krijgt elk lopend project hier een eigen opdracht. Je kunt er ook zelf een aanmaken.`
          : 'Maak er zelf een aan, of kies een ander jaar.',
      }
    : hasActiveFilter
      ? { text: 'Geen opdrachten gevonden', uitleg: 'Pas je zoekopdracht of filters aan.' }
      : { text: 'Nog geen opdrachten', uitleg: 'Zodra er een opdracht binnenkomt verschijnt die hier.' };

  const smal = useIsPhone();

  // One set of totals, of the opdrachten in the list, for the cards and for the
  // row under the table: search and filters count in both.
  const totalen = opdrachtTotalen(filteredOpdrachten);
  const filteredBudget = totalen.budget;
  const filteredGerealiseerd = totalen.gerealiseerd;
  const uitnutting = calculateUtilization(filteredBudget, filteredGerealiseerd);
  const geannuleerdTekst = totalen.geannuleerdBudget > 0
    ? `Het budget van geannuleerde opdrachten telt niet mee: ${formatCurrency(totalen.geannuleerdBudget)}.`
    : null;

  const figures = [
    { label: 'Aantal opdrachten', value: String(filteredOpdrachten.length) },
    { label: 'Totaal budget', value: formatCurrencyCompact(filteredBudget) },
    { label: 'Totaal gerealiseerd', value: formatCurrencyCompact(filteredGerealiseerd) },
    { label: 'Uitnutting', value: uitnutting == null ? '-' : formatPercentage(uitnutting) },
  ];

  const clearFilters = () => {
    setTypeFilter(new Set());
    setStatusFilter(new Set());
    setApiFilters({});
  };

  const setYear = (year: string) =>
    setApiFilters((f) => ({ ...f, begrotingsjaar: year ? Number(year) : undefined }));

  // On a phone the short lists are rows you tap, as in the other filter sheets;
  // the long ones stay a field to search in.
  const filterFields = (
    <>
      {smal ? (
        <>
          <FilterGroup title="Type" value={typeFilter} onChange={setTypeFilter} options={TYPE_OPTIONS} allLabel="Alle typen" emptyIsAll />
          <FilterGroup title="Status" value={statusFilter} onChange={setStatusFilter} options={STATUS_OPTIONS} allLabel="Alle statussen" emptyIsAll />
          <ChoiceGroup
            title="Begrotingsjaar"
            value={apiFilters.begrotingsjaar ? String(apiFilters.begrotingsjaar) : ''}
            onChange={setYear}
            options={[{ value: '', label: 'Alle jaren' }, ...yearOptions]}
          />
        </>
      ) : (
        <>
          <MultiSelect
            value={typeFilter}
            onChange={setTypeFilter}
            options={TYPE_OPTIONS}
            allLabel="Alle typen"
          />
          <MultiSelect
            value={statusFilter}
            onChange={setStatusFilter}
            options={STATUS_OPTIONS}
            allLabel="Alle statussen"
          />
          <CreatableSelect
            value={apiFilters.begrotingsjaar ? String(apiFilters.begrotingsjaar) : ''}
            onChange={setYear}
            options={yearOptions}
            placeholder="Alle jaren"
            searchable={false}
            onClear={() => setYear('')}
          />
        </>
      )}
      <CreatableSelect
        value={apiFilters.opdrachtnemer_eenheid_id ?? ''}
        onChange={(v) =>
          setApiFilters((f) => ({
            ...f,
            opdrachtnemer_eenheid_id: v || undefined,
          }))
        }
        options={opdrachtnemerOptions}
        label={smal ? 'Opdrachtnemer' : undefined}
        hideOptional
        placeholder="Alle opdrachtnemers"
        onClear={() =>
          setApiFilters((f) => ({ ...f, opdrachtnemer_eenheid_id: undefined }))
        }
      />
      <CreatableSelect
        value={currentPerson && apiFilters.verantwoordelijke_id === currentPerson.id ? MY_OPDRACHTEN_SENTINEL : (apiFilters.verantwoordelijke_id ?? '')}
        onChange={(v) => {
          const resolved = v === MY_OPDRACHTEN_SENTINEL ? currentPerson?.id : v;
          setApiFilters((f) => ({
            ...f,
            verantwoordelijke_id: resolved || undefined,
          }));
        }}
        options={verantwoordelijkeOptions}
        label={smal ? 'Verantwoordelijke' : undefined}
        hideOptional
        placeholder="Alle verantwoordelijken"
        onClear={() =>
          setApiFilters((f) => ({ ...f, verantwoordelijke_id: undefined }))
        }
      />
      <CreatableSelect
        value={apiFilters.instrument_id ?? ''}
        onChange={(v) =>
          setApiFilters((f) => ({
            ...f,
            instrument_id: v || undefined,
          }))
        }
        options={instrumentOptions}
        label={smal ? 'Instrument' : undefined}
        hideOptional
        placeholder="Alle instrumenten"
        onClear={() =>
          setApiFilters((f) => ({ ...f, instrument_id: undefined }))
        }
      />
    </>
  );

  usePhoneAction(hasPermission('opdracht:create') ? 'Nieuwe opdracht' : undefined, () => openOpdrachtCreate());

  return (
    <nldd-container gap="24">
      {fccJaar?.wacht && (
        <nldd-container gap="8">
          <nldd-banner
            variant="warning"
            size="sm"
            text={`Nog geen bedragen uit FCC voor ${fccJaar.huidig_jaar}`}
            supporting-text={
              magFccSync
                ? `Bevestig eerst of FCC al op ${fccJaar.fcc_jaar + 1} staat.`
                : `Een beheerder bevestigt eerst of FCC al op ${fccJaar.fcc_jaar + 1} staat.`
            }
          />
          {magFccSync && (
            <NlddButton width="fit-content" variant="secondary" size="sm" text="Begrotingsjaar bevestigen" onClick={() => setAansluitingOpen(true)} />
          )}
        </nldd-container>
      )}
      <FccAansluitingModal open={aansluitingOpen} onClose={() => setAansluitingOpen(false)} />
      {isLoadingError ? null : smal ? (
        <nldd-card>
          <nldd-container padding="16" layout="grid" gap="16" column-count={2} sm-column-count={2}>
            {figures.map((figure) => <SummaryFigure key={figure.label} {...figure} />)}
          </nldd-container>
        </nldd-card>
      ) : (
        <nldd-collection layout="grid" item-min-width="160px" gap="12">
          {figures.map((figure) => (
            <nldd-card key={figure.label}>
              <nldd-container padding="16">
                <SummaryFigure {...figure} />
              </nldd-container>
            </nldd-card>
          ))}
        </nldd-collection>
      )}

      {/* On a phone one row: search, the occasional actions, new. */}
      {smal ? (
        <nldd-container layout="row" gap="8" vertical-alignment="center">
          <nldd-container grow width="0">
            <OpdrachtenSearchField value={searchInput} onChange={setSearchInput} />
          </nldd-container>
          <ActionMenu
            accessibleLabel="Meer acties"
            variant="secondary"
            actions={[
              ...(hasPermission('opdracht:update')
                ? [{ text: 'Contacten en eenheden matchen', icon: 'sparkles', disabled: bulkMatch.isPending, onSelect: () => bulkMatch.mutate(true) }]
                : []),
              ...(magFccSync
                ? [
                    { text: 'FCC Sync', icon: 'refresh', disabled: fccSync.isPending, onSelect: () => fccSync.mutate() },
                    { text: 'Aansluiting met FCC', icon: 'check-list', onSelect: () => setAansluitingOpen(true) },
                  ]
                : []),
            ]}
          />
        </nldd-container>
      ) : (
        <PageToolbar
          actions={
            <>
              {hasPermission('opdracht:update') && (
                  <NlddButton
                    variant="secondary"
                    startIcon="sparkles"
                    loading={bulkMatch.isPending}
                    onClick={() => bulkMatch.mutate(true)}
                    disabled={bulkMatch.isPending}
                    text={bulkMatch.isPending ? 'Matchen...' : 'Contacten & eenheden matchen'}
                    compactBelowSm
                  />
              )}
              {magFccSync && (
                  <NlddButton
                    variant="secondary"
                    startIcon="check-list"
                    onClick={() => setAansluitingOpen(true)}
                    text="Aansluiting met FCC"
                    compactBelowSm
                  />
              )}
              {magFccSync && (
                  <NlddButton
                    variant="secondary"
                    startIcon="refresh"
                    loading={fccSync.isPending}
                    onClick={() => fccSync.mutate()}
                    disabled={fccSync.isPending}
                    text="FCC Sync"
                    compactBelowSm
                  />
              )}
              {hasPermission('opdracht:create') && (
                  <NlddButton startIcon="plus" onClick={() => openOpdrachtCreate()} text="Nieuwe opdracht" compactBelowSm />
              )}
            </>
          }
        >
          <nldd-container width="224px">
            <OpdrachtenSearchField value={searchInput} onChange={setSearchInput} />
          </nldd-container>
        </PageToolbar>
      )}

      <FilterPanel activeCount={activeFilterCount}>
        <nldd-container layout="grid" gap={smal ? '16' : '8'} column-count={1} sm-column-count={1} md-column-count={3} lg-column-count={6}>
          {filterFields}
        </nldd-container>
        {smal && activeFilterCount > 0 && (
          <NlddButton variant="secondary" width="full" onClick={clearFilters} text="Filters wissen" />
        )}
      </FilterPanel>
      {fccEnabled && lastSync?.last_synced_at && (
        <nldd-text size="xs" color="secondary">
          <p>Laatste FCC-import: {timeAgo(lastSync.last_synced_at)}</p>
        </nldd-text>
      )}

      {/* Rows on a phone, a table from `sm` up. */}
      {smal ? (
        <nldd-container gap="12">
          {isLoading ? (
            <nldd-inline-dialog variant="loading" text="Laden..." />
          ) : isLoadingError ? (
            <LoadError what="De opdrachten" onRetry={refetch} />
          ) : filteredOpdrachten.length === 0 ? (
            <nldd-inline-dialog text={leeg.text} supporting-text={leeg.uitleg} />
          ) : (
            <>
              <nldd-list appearance="box-base" dividers="always" accessible-label="Opdrachten">
                {filteredOpdrachten.map((o) => (
                  <OpdrachtListItem key={o.id} opdracht={o} onOpen={() => openOpdrachtDetail(o.id)} />
                ))}
              </nldd-list>
              <nldd-text size="sm" color="secondary">
                <p>
                  {filteredOpdrachten.length} {filteredOpdrachten.length === 1 ? 'opdracht' : 'opdrachten'},
                  budget {formatCurrency(filteredBudget)}, gerealiseerd {formatCurrency(filteredGerealiseerd)}.
                  {geannuleerdTekst && ` ${geannuleerdTekst}`}
                </p>
              </nldd-text>
            </>
          )}
        </nldd-container>
      ) : (
        <nldd-container gap="8">
        <OpdrachtenTable label="Opdrachten">
          {isLoading ? (
            <div slot="empty">
              <nldd-inline-dialog variant="loading" text="Laden..." />
            </div>
          ) : isLoadingError ? (
            <div slot="empty">
              <LoadError what="De opdrachten" onRetry={refetch} />
            </div>
          ) : filteredOpdrachten.length === 0 ? (
            <div slot="empty">
              <nldd-inline-dialog text={leeg.text} supporting-text={leeg.uitleg} />
            </div>
          ) : (
            filteredOpdrachten.map((o) => (
              <OpdrachtRow key={o.id} opdracht={o} onOpen={() => openOpdrachtDetail(o.id)} />
            ))
          )}
        </OpdrachtenTable>
          {filteredOpdrachten.length > 0 && (
            <nldd-container layout="row" gap="24" padding-inline="8" padding-block="8">
              <nldd-text size="sm" weight="medium"><p>Totaal ({filteredOpdrachten.length} opdrachten)</p></nldd-text>
              <nldd-spacer direction="horizontal" size="flexible" />
              <nldd-text size="sm" weight="medium"><p>{formatCurrency(filteredBudget)}</p></nldd-text>
              <nldd-text size="sm" weight="medium"><p>{formatCurrency(filteredGerealiseerd)}</p></nldd-text>
            </nldd-container>
          )}
          {geannuleerdTekst && (
            <nldd-container padding-inline="8">
              <nldd-text size="xs" color="secondary"><p>{geannuleerdTekst}</p></nldd-text>
            </nldd-container>
          )}
        </nldd-container>
      )}

      {jaar && doorlopend.length > 0 && (
        <nldd-container gap="8">
          <nldd-title size="display-6"><h2>{`Lopen door in ${jaar} (${doorlopend.length})`}</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>Opdrachten uit eerdere jaren. De bedragen horen bij dat eerdere jaar en tellen hierboven niet mee.</p>
          </nldd-text>
          {smal ? (
            <nldd-list appearance="box-base" dividers="always" accessible-label={`Lopen door in ${jaar}`}>
              {doorlopend.map((o) => (
                <OpdrachtListItem key={o.id} opdracht={o} onOpen={() => openOpdrachtDetail(o.id)} />
              ))}
            </nldd-list>
          ) : (
            <OpdrachtenTable label={`Lopen door in ${jaar}`}>
              {doorlopend.map((o) => (
                <OpdrachtRow key={o.id} opdracht={o} onOpen={() => openOpdrachtDetail(o.id)} />
              ))}
            </OpdrachtenTable>
          )}
        </nldd-container>
      )}
    </nldd-container>
  );
}
