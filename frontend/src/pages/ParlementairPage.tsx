import { useState, useCallback, useId, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useDebounce } from '@/hooks/useDebounce';
import { useToast } from '@/contexts/ToastContext';
import { MultiSelect } from '@/components/common/MultiSelect';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ParlementairReviewCard } from '@/components/parlementair/ParlementairReviewCard';
import { ParlementairRow } from '@/components/parlementair/ParlementairRow';
import {
  ActiveFilters,
  FilterGroup,
  MenuAction,
  MoreMenu,
  PhoneFilterBar,
  SearchField,
} from '@/components/common/PhoneFilters';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useNlddEvent } from '@/components/nldd/events';
import {
  useParlementairItems,
  useTriggerParlementairImport,
  useReprocessParlementairItems,
} from '@/hooks/useParlementair';
import type { ParlementairItemStatus } from '@/types';
import {
  PARLEMENTAIR_TYPE_LABELS,
  ALL_PARLEMENTAIR_TYPES,
} from '@/types';
import type { ReprocessResult } from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';

const REPROCESS_TYPES = ['toezegging', 'motie', 'kamervraag'] as const;

const REPROCESS_TYPE_PLURALS: Record<string, string> = {
  toezegging: 'Toezeggingen',
  motie: 'Moties',
  kamervraag: 'Kamervragen',
};

const parlementairTypeOptions: MultiSelectOption[] = ALL_PARLEMENTAIR_TYPES.map((t) => ({
  value: t,
  label: PARLEMENTAIR_TYPE_LABELS[t] ?? t,
}));

const statusFilters: { value: ParlementairItemStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'Alles' },
  { value: 'imported', label: 'Te beoordelen' },
  { value: 'reviewed', label: 'Beoordeeld' },
  { value: 'rejected', label: 'Afgewezen' },
  { value: 'out_of_scope', label: 'Buiten scope' },
  { value: 'pending', label: 'In wachtrij' },
];

/**
 * Content-switching tab bar for the status filter. `nldd-tab-bar` self-manages
 * `current` on click and arrow-key navigation (non-`navigation` mode), so this
 * only needs to read the id back off `tab-change`'s `detail.item` — same
 * pattern as AdminPage's tab bar.
 */
function StatusTabBar({
  value,
  onChange,
}: {
  value: ParlementairItemStatus | 'all';
  onChange: (v: ParlementairItemStatus | 'all') => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(
    ref,
    'tab-change',
    useCallback(
      (event: Event) => {
        const item = (event as CustomEvent<{ item?: HTMLElement }>).detail?.item;
        const next = item?.dataset.statusValue as ParlementairItemStatus | 'all' | undefined;
        if (next) onChange(next);
      },
      [onChange],
    ),
  );

  return (
    <nldd-tab-bar ref={ref} variant="text" accessible-label="Filter op status">
      {statusFilters.map((filter) => (
        <nldd-tab-bar-item
          key={filter.value}
          text={filter.label}
          current={value === filter.value ? true : undefined}
          data-status-value={filter.value}
        />
      ))}
    </nldd-tab-bar>
  );
}

export function ParlementairPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const highlightItemId = searchParams.get('item') || searchParams.get('motie');
  const [statusFilter, setStatusFilter] = useState<ParlementairItemStatus | 'all'>(
    highlightItemId ? 'all' : 'imported'
  );
  const [enabledTypes, setEnabledTypes] = useState<Set<string>>(
    () => new Set(ALL_PARLEMENTAIR_TYPES),
  );
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebounce(searchInput, 300);

  const handleTypesChange = useCallback((next: Set<string>) => {
    setEnabledTypes(next);
  }, []);

  // Build API filters — only send type filter when not all types are selected
  const allTypesSelected = enabledTypes.size === ALL_PARLEMENTAIR_TYPES.length;
  const filters = {
    ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
  };
  const { data: imports, isLoading } = useParlementairItems(
    Object.keys(filters).length > 0 ? filters : undefined
  );

  // Client-side type filter
  const filteredImports = imports?.filter((item) =>
    allTypesSelected || enabledTypes.has(item.type)
  );

  // On a phone an item opens in a sheet, and the URL says which: the back
  // button of the phone then closes the sheet instead of leaving the page.
  const openItem = imports?.find((item) => item.id === highlightItemId);
  // The sheet keeps its content while it slides away.
  const [lastItem, setLastItem] = useState(openItem);
  if (openItem && openItem !== lastItem) setLastItem(openItem);
  const showItem = (id: string) => {
    setSearchParams((prev) => {
      prev.set('item', id);
      return prev;
    }, { state: { sheet: true } });
  };
  const hideItem = () => {
    if ((location.state as { sheet?: boolean } | null)?.sheet) {
      navigate(-1);
      return;
    }
    setSearchParams((prev) => {
      prev.delete('item');
      prev.delete('motie');
      return prev;
    }, { replace: true });
  };

  const { showSuccess, showError } = useToast();
  const triggerImport = useTriggerParlementairImport();
  const [reprocessConfirm, setReprocessConfirm] = useState<string | null>(null);
  const reprocessMenuTriggerId = useId();

  const formatReprocessResult = (result: ReprocessResult, plural: string) => {
    if (result.total === 0) return `Geen ongekoppelde ${plural.toLowerCase()} om te herverwerken.`;
    const parts: string[] = [];
    if (result.matched > 0) parts.push(`${result.matched} gekoppeld`);
    if (result.out_of_scope > 0) parts.push(`${result.out_of_scope} buiten scope`);
    if (result.skipped > 0) parts.push(`${result.skipped} overgeslagen`);
    return `${result.total} ${plural.toLowerCase()} herverwerkt: ${parts.join(', ')}.`;
  };

  const reprocess = useReprocessParlementairItems();

  const handleReprocessType = (itemType: string) => {
    setReprocessConfirm(itemType);
  };

  const handleReprocessAll = () => {
    setReprocessConfirm('__all__');
  };

  const executeReprocess = async () => {
    if (!reprocessConfirm) return;
    setReprocessConfirm(null);

    if (reprocessConfirm === '__all__') {
      const results: string[] = [];
      for (const t of REPROCESS_TYPES) {
        try {
          const result = await reprocess.mutateAsync(t);
          if (result.error === 'no_llm') {
            showError('Geen LLM-provider geconfigureerd. Herverwerken is niet mogelijk.');
            return;
          }
          const plural = REPROCESS_TYPE_PLURALS[t] ?? t;
          results.push(formatReprocessResult(result, plural));
        } catch {
          return;
        }
      }
      if (results.length > 0) showSuccess(results.join('\n'));
    } else {
      const plural = REPROCESS_TYPE_PLURALS[reprocessConfirm] ?? reprocessConfirm;
      reprocess.mutate(reprocessConfirm, {
        onSuccess: (result) => {
          if (result.error === 'no_llm') {
            showError('Geen LLM-provider geconfigureerd. Herverwerken is niet mogelijk.');
            return;
          }
          showSuccess(formatReprocessResult(result, plural));
        },
      });
    }
  };

  const eitherPending = triggerImport.isPending || reprocess.isPending;

  const searchField = (
    <SearchField
      value={searchInput}
      onChange={setSearchInput}
      placeholder="Zoek in kamerstukken..."
      accessibleLabel="Zoek in kamerstukken"
    />
  );

  return (
    <nldd-container gap={isMobile ? '16' : '24'}>
      {/* Page header */}
      {isMobile ? (
        <nldd-container gap="12">
          <PhoneFilterBar
            search={searchField}
            filters={
              <FilterGroup title="Type" value={enabledTypes} onChange={handleTypesChange} options={parlementairTypeOptions} allLabel="Alle typen" />
            }
            actions={
              <MoreMenu accessibleLabel="Meer acties" variant="secondary" loading={eitherPending}>
                <MenuAction text="Importeer nieuwe kamerstukken" icon="refresh" onClick={() => triggerImport.mutate()} />
                <nldd-menu-group text="Herverwerk">
                  <MenuAction text="Alle kamerstukken" onClick={handleReprocessAll} />
                  {REPROCESS_TYPES.map((t) => (
                    <MenuAction key={t} text={REPROCESS_TYPE_PLURALS[t]} onClick={() => handleReprocessType(t)} />
                  ))}
                </nldd-menu-group>
              </MoreMenu>
            }
          />
          <ActiveFilters value={enabledTypes} onChange={handleTypesChange} options={parlementairTypeOptions} />
        </nldd-container>
      ) : <nldd-toolbar accessible-label="Kamerstukacties">
        <nldd-toolbar-item slot="start" priority={1} min-width="60%">
          {/* Filters share the toolbar row with the actions, and wrap only
              when the room runs out. `min-width` makes the item fluid; a
              percentage lets it give way to the end items instead of pushing
              them into the overflow menu. Each field has a fixed width,
              because a fit-content container measures its children and they
              measure it back. */}
          <nldd-container layout="wrap" gap="8" vertical-alignment="center">
            <nldd-container width="224px">
              {searchField}
            </nldd-container>
            <nldd-container width="208px">
              <MultiSelect
                value={enabledTypes}
                onChange={handleTypesChange}
                options={parlementairTypeOptions}
                allLabel="Alle typen"
              />
            </nldd-container>
          </nldd-container>
        </nldd-toolbar-item>
        <nldd-toolbar-item slot="end">
          <NlddButton
            id={reprocessMenuTriggerId}
            variant="secondary"
            startIcon="undo"
            loading={reprocess.isPending}
            disabled={eitherPending}
            title="Herverwerk kamerstukken die nog geen koppelingen hebben via LLM-matching"
            text={reprocess.isPending ? 'Herverwerken...' : 'Herverwerk kamerstukken'}
          />
          <nldd-menu anchor={reprocessMenuTriggerId}>
            <MenuAction text="Alle kamerstukken" onClick={handleReprocessAll} />
            {REPROCESS_TYPES.map((t) => (
              <MenuAction key={t} text={REPROCESS_TYPE_PLURALS[t]} onClick={() => handleReprocessType(t)} />
            ))}
          </nldd-menu>
          <nldd-menu-item slot="overflow" text="Herverwerk kamerstukken" icon="undo" />
        </nldd-toolbar-item>
        <nldd-toolbar-item slot="end" priority={2}>
          <NlddButton
            startIcon="refresh"
            loading={triggerImport.isPending}
            onClick={() => triggerImport.mutate()}
            disabled={eitherPending}
            title="Haal nieuwe kamerstukken op uit de Tweede en Eerste Kamer"
            text={triggerImport.isPending ? 'Importeren...' : 'Importeer nieuwe kamerstukken'}
          />
          <nldd-menu-item slot="overflow" text="Importeer nieuwe kamerstukken" icon="refresh" />
        </nldd-toolbar-item>
      </nldd-toolbar>}

      {/* Status tabs */}
      <StatusTabBar value={statusFilter} onChange={setStatusFilter} />

      {/* Content */}
      {isLoading ? (
        <LoadingSpinner padding="64" />
      ) : !filteredImports || filteredImports.length === 0 ? (
        <EmptyState
          title="Geen kamerstukken gevonden"
          description={
            statusFilter === 'imported'
              ? 'Er zijn geen kamerstukken die beoordeeld moeten worden.'
              : 'Er zijn geen kamerstukken met deze status.'
          }
        />
      ) : isMobile ? (
        <nldd-list appearance="box-base" accessible-label="Kamerstukken">
          {filteredImports.map((item) => (
            <ParlementairRow
              key={item.id}
              item={item}
              showStatus={statusFilter === 'all'}
              onOpen={() => showItem(item.id)}
            />
          ))}
        </nldd-list>
      ) : (
        <nldd-container gap="12">
          {filteredImports.map((item) => (
            <ParlementairReviewCard
              key={item.id}
              item={item}
              defaultExpanded={item.id === highlightItemId}
            />
          ))}
        </nldd-container>
      )}

      {isMobile && lastItem && (
        <ParlementairReviewCard
          key={lastItem.id}
          item={lastItem}
          sheet={{ open: !!openItem, onClose: hideItem }}
        />
      )}

      <ConfirmDialog
        open={!!reprocessConfirm}
        onClose={() => setReprocessConfirm(null)}
        onConfirm={executeReprocess}
        title="Herverwerken bevestigen"
        confirmLabel="Herverwerken"
        loading={reprocess.isPending}
      >
        {reprocessConfirm === '__all__'
          ? 'Alle ongekoppelde kamerstukken herverwerken via LLM-matching? Dit kan even duren.'
          : `Alle ongekoppelde ${(REPROCESS_TYPE_PLURALS[reprocessConfirm ?? ''] ?? reprocessConfirm ?? '').toLowerCase()} herverwerken via LLM-matching? Dit kan even duren.`}
      </ConfirmDialog>
    </nldd-container>
  );
}
