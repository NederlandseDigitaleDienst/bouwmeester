import { useCallback, useId, useRef, useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useOpdrachten, useOpdrachtenSummary, useMatchOpdrachtContactsBulk } from '@/hooks/useOpdrachten';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { usePeople } from '@/hooks/usePeople';
import { useNodes } from '@/hooks/useNodes';
import { useTriggerFccSync, useFccSchema, useLastFccSync } from '@/hooks/useFcc';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { useOpdrachtCreate } from '@/contexts/OpdrachtCreateContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePermissions } from '@/hooks/usePermissions';
import { MultiSelect } from '@/components/common/MultiSelect';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import type { SelectOption } from '@/components/common/CreatableSelect';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { useMediaQuery } from '@/hooks/useMediaQuery';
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
import { formatCurrency, formatCurrencyCompact, formatPercentage } from '@/utils/format';
import { timeAgo } from '@/utils/dates';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { Modal } from '@/components/common/Modal';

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

/** The occasional actions on a phone, behind one button beside the search field. */
function MoreActionsMenu({
  onMatch,
  matching,
  onSync,
  syncing,
}: {
  onMatch?: () => void;
  matching: boolean;
  onSync?: () => void;
  syncing: boolean;
}) {
  const triggerId = useId();
  const matchRef = useRef<HTMLElement>(null);
  const syncRef = useRef<HTMLElement>(null);
  useNlddEvent(matchRef, 'select', onMatch);
  useNlddEvent(syncRef, 'select', onSync);
  if (!onMatch && !onSync) return null;
  return (
    <>
      <nldd-icon-button
        id={triggerId}
        icon="ellipsis"
        appearance="neutral-tinted"
        accessible-label="Meer acties"
        popup-type="menu"
      />
      <nldd-menu anchor={triggerId}>
        {onMatch && (
          <nldd-menu-item
            ref={matchRef}
            text="Contacten en eenheden matchen"
            icon="sparkles"
            {...(matching ? { disabled: true } : {})}
          />
        )}
        {onSync && (
          <nldd-menu-item
            ref={syncRef}
            text="FCC Sync"
            icon="refresh"
            {...(syncing ? { disabled: true } : {})}
          />
        )}
      </nldd-menu>
    </>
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

/** One opdracht in the phone list: a row that opens it. */
function OpdrachtListItem({ opdracht: o, onOpen }: { opdracht: Opdracht; onOpen: () => void }) {
  const meta = [
    OPDRACHT_TYPE_LABELS[o.type as OpdrachtType] || o.type,
    o.begrotingsjaar,
    o.opdrachtnemer?.afkorting || o.opdrachtnemer?.naam,
    formatCurrencyCompact(o.budget ?? 0),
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
    setSearchParams(params, { replace: true });
  }, [apiFilters.verantwoordelijke_id, apiFilters.instrument_id, setSearchParams]);

  // Client-side filters
  const [searchInput, setSearchInput] = useState('');
  const searchQuery = useDebounce(searchInput, 200);
  const [typeFilter, setTypeFilter] = useState<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<string>>(new Set());

  const fccSync = useTriggerFccSync();
  const { data: fccSchema } = useFccSchema(hasPermission('fcc:sync'));
  const fccEnabled = Object.keys(fccSchema?.entity_sets ?? {}).length > 0;
  const { data: lastSync } = useLastFccSync(hasPermission('fcc:sync'));
  const bulkMatch = useMatchOpdrachtContactsBulk();
  const { data: opdrachten = [], isLoading } = useOpdrachten(apiFilters);
  const { data: summary } = useOpdrachtenSummary(apiFilters);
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
  const { data: instrumenten = [] } = useNodes(NodeType.INSTRUMENT);

  // Derive year options from data
  const yearOptions: SelectOption[] = useMemo(() => {
    const years = [...new Set(opdrachten.map((o) => o.begrotingsjaar))].sort((a, b) => b - a);
    const currentYear = new Date().getFullYear();
    const allYears = years.length > 0 ? years : [currentYear - 1, currentYear, currentYear + 1];
    return allYears.map((y) => ({ value: String(y), label: String(y) }));
  }, [opdrachten]);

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
  const filteredOpdrachten = useMemo(() => {
    let result = opdrachten;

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
  }, [opdrachten, searchQuery, typeFilter, statusFilter]);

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

  // Only matters below `sm`, where the filters live in a sheet.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const smal = useMediaQuery('(max-width: 640px)');

  // Totals from server-side summary (for summary cards)
  const totaalBudget = summary?.totaal_budget ?? 0;
  const totaalGerealiseerd = summary?.totaal_gerealiseerd ?? 0;
  const uitnutting = summary?.uitnutting_percentage ?? 0;

  // Totals from filtered list (for table footer)
  const filteredBudget = filteredOpdrachten.reduce((sum, o) => sum + (o.budget ?? 0), 0);
  const filteredGerealiseerd = filteredOpdrachten.reduce(
    (sum, o) => sum + (o.gerealiseerd ?? 0),
    0,
  );

  const figures = [
    { label: 'Aantal opdrachten', value: String(summary?.count ?? opdrachten.length) },
    { label: 'Totaal budget', value: formatCurrencyCompact(totaalBudget) },
    { label: 'Totaal gerealiseerd', value: formatCurrencyCompact(totaalGerealiseerd) },
    { label: 'Uitnutting', value: formatPercentage(uitnutting) },
  ];

  const clearFilters = () => {
    setTypeFilter(new Set());
    setStatusFilter(new Set());
    setApiFilters({});
  };

  const filterFields = (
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
        onChange={(v) =>
          setApiFilters((f) => ({
            ...f,
            begrotingsjaar: v ? Number(v) : undefined,
          }))
        }
        options={yearOptions}
        placeholder="Alle jaren"
        searchable={false}
        onClear={() =>
          setApiFilters((f) => ({ ...f, begrotingsjaar: undefined }))
        }
      />
      <CreatableSelect
        value={apiFilters.opdrachtnemer_eenheid_id ?? ''}
        onChange={(v) =>
          setApiFilters((f) => ({
            ...f,
            opdrachtnemer_eenheid_id: v || undefined,
          }))
        }
        options={opdrachtnemerOptions}
        placeholder="Alle opdrachtnemers"
        onClear={() =>
          setApiFilters((f) => ({ ...f, opdrachtnemer_eenheid_id: undefined }))
        }
      />
      <CreatableSelect
        value={apiFilters.verantwoordelijke_id === currentPerson?.id ? MY_OPDRACHTEN_SENTINEL : (apiFilters.verantwoordelijke_id ?? '')}
        onChange={(v) => {
          const resolved = v === MY_OPDRACHTEN_SENTINEL ? currentPerson?.id : v;
          setApiFilters((f) => ({
            ...f,
            verantwoordelijke_id: resolved || undefined,
          }));
        }}
        options={verantwoordelijkeOptions}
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
        placeholder="Alle instrumenten"
        onClear={() =>
          setApiFilters((f) => ({ ...f, instrument_id: undefined }))
        }
      />
    </>
  );

  return (
    <nldd-container gap="24">
      {smal ? (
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

      {/* On a phone one row: search, filters, the rest of the actions, new. */}
      {smal ? (
        <nldd-container layout="row" gap="8" vertical-alignment="center">
          <nldd-container grow width="0">
            <OpdrachtenSearchField value={searchInput} onChange={setSearchInput} />
          </nldd-container>
          <NlddIconButton
            icon="filter"
            variant={activeFilterCount > 0 ? 'accent-filled' : 'neutral-tinted'}
            accessibleLabel={activeFilterCount > 0 ? `Filters (${activeFilterCount} actief)` : 'Filters'}
            onClick={() => setFiltersOpen(true)}
          />
          <MoreActionsMenu
            onMatch={hasPermission('opdracht:update') ? () => bulkMatch.mutate(true) : undefined}
            matching={bulkMatch.isPending}
            onSync={fccEnabled && hasPermission('fcc:sync') ? () => fccSync.mutate() : undefined}
            syncing={fccSync.isPending}
          />
          {hasPermission('opdracht:create') && (
            <NlddIconButton
              icon="plus"
              variant="primary"
              accessibleLabel="Nieuwe opdracht"
              onClick={() => openOpdrachtCreate()}
            />
          )}
        </nldd-container>
      ) : (
        <nldd-toolbar accessible-label="Opdrachtacties">
          <nldd-toolbar-item slot="start" priority={1} min-width="224px">
            {/* A fixed width: a fit-content container measures its children and
                they measure it back. */}
            <nldd-container width="224px">
              <OpdrachtenSearchField value={searchInput} onChange={setSearchInput} />
            </nldd-container>
          </nldd-toolbar-item>
          {hasPermission('opdracht:update') && (
            <nldd-toolbar-item slot="end" priority={1}>
              <NlddButton
                variant="secondary"
                startIcon="sparkles"
                loading={bulkMatch.isPending}
                onClick={() => bulkMatch.mutate(true)}
                disabled={bulkMatch.isPending}
                text={bulkMatch.isPending ? 'Matchen...' : 'Contacten & eenheden matchen'}
                compactBelowSm
              />
              <nldd-menu-item slot="overflow" text="Contacten & eenheden matchen" icon="sparkles"></nldd-menu-item>
            </nldd-toolbar-item>
          )}
          {fccEnabled && hasPermission('fcc:sync') && (
            <nldd-toolbar-item slot="end" priority={2}>
              <NlddButton
                variant="secondary"
                startIcon="refresh"
                loading={fccSync.isPending}
                onClick={() => fccSync.mutate()}
                disabled={fccSync.isPending}
                text="FCC Sync"
                compactBelowSm
              />
              <nldd-menu-item slot="overflow" text="FCC Sync" icon="refresh"></nldd-menu-item>
            </nldd-toolbar-item>
          )}
          {hasPermission('opdracht:create') && (
            <nldd-toolbar-item slot="end" priority={4}>
              <NlddButton startIcon="plus" onClick={() => openOpdrachtCreate()} text="Nieuwe opdracht" compactBelowSm />
              <nldd-menu-item slot="overflow" text="Nieuwe opdracht" icon="plus"></nldd-menu-item>
            </nldd-toolbar-item>
          )}
        </nldd-toolbar>
      )}

      {smal ? (
        <Modal
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          title="Filters"
          placement="right"
          size="sm"
          dismissText="Klaar"
        >
          <nldd-container gap="16">
            {filterFields}
            {activeFilterCount > 0 && (
              <NlddButton variant="secondary" width="full" onClick={clearFilters} text="Filters wissen" />
            )}
          </nldd-container>
        </Modal>
      ) : (
        <nldd-container layout="grid" gap="8" md-column-count={3} lg-column-count={6}>
          {filterFields}
        </nldd-container>
      )}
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
          ) : filteredOpdrachten.length === 0 ? (
            <nldd-inline-dialog
              text={hasActiveFilter ? 'Geen opdrachten gevonden' : 'Nog geen opdrachten'}
              supporting-text={
                hasActiveFilter
                  ? 'Pas je zoekopdracht of filters aan.'
                  : 'Zodra er een opdracht binnenkomt verschijnt die hier.'
              }
            />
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
                  budget {formatCurrency(filteredBudget)}, gerealiseerd {formatCurrency(filteredGerealiseerd)}
                </p>
              </nldd-text>
            </>
          )}
        </nldd-container>
      ) : (
        <nldd-container gap="8">
        <nldd-table
          columns="minmax(200px,1.6fr) 140px 80px minmax(140px,1fr) minmax(140px,1fr) 120px 136px minmax(140px,1fr)"
          accessible-label="Opdrachten"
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
          {isLoading ? (
            <div slot="empty">
              <nldd-inline-dialog variant="loading" text="Laden..." />
            </div>
          ) : filteredOpdrachten.length === 0 ? (
            <div slot="empty">
              <nldd-inline-dialog
                text={hasActiveFilter ? 'Geen opdrachten gevonden' : 'Nog geen opdrachten'}
                supporting-text={
                  hasActiveFilter
                    ? 'Pas je zoekopdracht of filters aan.'
                    : 'Zodra er een opdracht binnenkomt verschijnt die hier.'
                }
              />
            </div>
          ) : (
            filteredOpdrachten.map((o) => (
              <OpdrachtRow key={o.id} opdracht={o} onOpen={() => openOpdrachtDetail(o.id)} />
            ))
          )}
        </nldd-table>
          {filteredOpdrachten.length > 0 && (
            <nldd-container layout="row" gap="24" padding-inline="8" padding-block="8">
              <nldd-text size="sm" weight="medium"><p>Totaal ({filteredOpdrachten.length} opdrachten)</p></nldd-text>
              <nldd-spacer direction="horizontal" size="flexible" />
              <nldd-text size="sm" weight="medium"><p>{formatCurrency(filteredBudget)}</p></nldd-text>
              <nldd-text size="sm" weight="medium"><p>{formatCurrency(filteredGerealiseerd)}</p></nldd-text>
            </nldd-container>
          )}
        </nldd-container>
      )}
    </nldd-container>
  );
}
