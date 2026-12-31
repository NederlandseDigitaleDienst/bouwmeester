import { useState, useCallback, useId } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useDebounce } from '@/hooks/useDebounce';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/contexts/ToastContext';
import { MultiSelect } from '@/components/common/MultiSelect';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { MeerTonen } from '@/components/common/MeerTonen';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ParlementairReviewCard } from '@/components/parlementair/ParlementairReviewCard';
import { ParlementairRow } from '@/components/parlementair/ParlementairRow';
import { ActiveFilters, FilterGroup, SearchField } from '@/components/common/FilterOptions';
import { FilterPanel } from '@/components/common/FilterPanel';
import { ActionMenu, MenuActionItem } from '@/components/nldd/ActionMenu';
import { SectionTabs } from '@/components/common/SectionTabs';
import { useIsPhone, useMediaQuery } from '@/hooks/useMediaQuery';
import {
  useParlementairItem,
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
import { PageToolbar } from '@/components/common/PageToolbar';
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

export function ParlementairPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  // Below this the toolbar has no room for its search field and filter, and
  // hides them: they are no menu items.
  const compact = useMediaQuery('(max-width: 1023px)');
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

  const allTypesSelected = enabledTypes.size === ALL_PARLEMENTAIR_TYPES.length;
  const filters = {
    ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
    ...(allTypesSelected ? {} : { types: [...enabledTypes].sort() }),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
  };
  const unfiltered = Object.keys(filters).length === 0;
  const { data, isLoading, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useParlementairItems(filters, enabledTypes.size > 0);
  // Without a type there is nothing to ask for, and the last answer still lingers.
  const listed = enabledTypes.size > 0 ? data?.pages.flat() ?? [] : [];

  // A link can point at an item further down than the first page.
  const listedItem = listed.find((item) => item.id === highlightItemId);
  const { data: linkedItem } = useParlementairItem(
    highlightItemId && !isLoading && !listedItem ? highlightItemId : undefined,
  );
  const imports = !isPhone && unfiltered && linkedItem && !listedItem ? [linkedItem, ...listed] : listed;

  // On a phone an item opens in a sheet, and the URL says which: the back
  // button of the phone then closes the sheet instead of leaving the page.
  const openItem = highlightItemId ? listedItem ?? linkedItem : undefined;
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
    // A decision also closes the sheet once it is saved. By then someone may
    // have closed it already, and going back again would leave the page.
    const current = new URLSearchParams(window.location.search);
    if (!current.has('item') && !current.has('motie')) return;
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

  const canImport = usePermissions().hasPermission('parlementair:import');
  const eitherPending = triggerImport.isPending || reprocess.isPending;

  const searchField = (
    <SearchField
      value={searchInput}
      onChange={setSearchInput}
      placeholder="Zoek in kamerstukken..."
      accessibleLabel="Zoek in kamerstukken"
    />
  );

  const typeFilter = (
    <nldd-container width="208px">
      <MultiSelect
        value={enabledTypes}
        onChange={handleTypesChange}
        options={parlementairTypeOptions}
        allLabel="Alle typen"
      />
    </nldd-container>
  );
  const statusTabs = (
    <SectionTabs value={statusFilter} onChange={setStatusFilter} options={statusFilters} accessibleLabel="Filter op status" />
  );

  return (
    <nldd-container gap={isPhone ? '16' : '24'}>
      {/* Page header */}
      {compact ? (
        <nldd-container gap="12">
          <nldd-container layout="row" gap="8" vertical-alignment="center">
            <nldd-container grow width="0">{searchField}</nldd-container>
            {canImport && <ActionMenu
              accessibleLabel="Meer acties"
              variant="secondary"
              loading={eitherPending}
              actions={[{ text: 'Importeer nieuwe kamerstukken', icon: 'refresh', onSelect: () => triggerImport.mutate() }]}
            >
              <nldd-menu-group text="Herverwerk">
                <MenuActionItem text="Alle kamerstukken" onSelect={handleReprocessAll} />
                {REPROCESS_TYPES.map((t) => (
                  <MenuActionItem key={t} text={REPROCESS_TYPE_PLURALS[t]} onSelect={() => handleReprocessType(t)} />
                ))}
              </nldd-menu-group>
            </ActionMenu>}
          </nldd-container>
          <nldd-container layout="wrap" gap="8" vertical-alignment="center">
            {isPhone && statusTabs}
            <FilterPanel activeCount={allTypesSelected ? 0 : 1}>
              {isPhone ? (
                <FilterGroup title="Type" value={enabledTypes} onChange={handleTypesChange} options={parlementairTypeOptions} allLabel="Alle typen" />
              ) : typeFilter}
            </FilterPanel>
          </nldd-container>
          {isPhone && <ActiveFilters value={enabledTypes} onChange={handleTypesChange} options={parlementairTypeOptions} />}
        </nldd-container>
      ) : <PageToolbar
        actions={canImport && (
          <>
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
              <MenuActionItem text="Alle kamerstukken" onSelect={handleReprocessAll} />
              {REPROCESS_TYPES.map((t) => (
                <MenuActionItem key={t} text={REPROCESS_TYPE_PLURALS[t]} onSelect={() => handleReprocessType(t)} />
              ))}
            </nldd-menu>
            <NlddButton
              startIcon="refresh"
              loading={triggerImport.isPending}
              onClick={() => triggerImport.mutate()}
              disabled={eitherPending}
              title="Haal nieuwe kamerstukken op uit de Tweede en Eerste Kamer"
              text={triggerImport.isPending ? 'Importeren...' : 'Importeer nieuwe kamerstukken'}
            />
          </>
        )}
      >
        <nldd-container width="224px">
          {searchField}
        </nldd-container>
        {typeFilter}
      </PageToolbar>}

      {/* Status tabs */}
      {!isPhone && statusTabs}

      {/* Content */}
      {isLoading ? (
        <LoadingSpinner padding="64" />
      ) : isError ? (
        <EmptyState
          title="Fout bij laden"
          description="De kamerstukken konden niet worden opgehaald. Probeer het opnieuw."
        />
      ) : imports.length === 0 ? (
        <EmptyState
          title="Geen kamerstukken gevonden"
          description={
            debouncedSearch || !allTypesSelected
              ? 'Geen kamerstuk past bij deze zoekterm en filters.'
              : statusFilter === 'imported'
              ? 'Er zijn geen kamerstukken die beoordeeld moeten worden.'
              : 'Er zijn geen kamerstukken met deze status.'
          }
        />
      ) : isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Kamerstukken">
          {imports.map((item) => (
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
          {imports.map((item) => (
            <ParlementairReviewCard
              key={item.id}
              item={item}
              defaultExpanded={item.id === highlightItemId}
            />
          ))}
        </nldd-container>
      )}

      {hasNextPage && imports.length > 0 && (
        <MeerTonen
          zichtbaar={imports.length}
          wat="kamerstukken"
          loading={isFetchingNextPage}
          onMeer={() => void fetchNextPage()}
        />
      )}

      {isPhone && lastItem && (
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
