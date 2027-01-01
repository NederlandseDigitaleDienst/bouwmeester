import { useState, useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useDebounce } from '@/hooks/useDebounce';
import { useFirstRows } from '@/hooks/useFirstRows';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/contexts/ToastContext';
import { MultiSelect } from '@/components/common/MultiSelect';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { MeerTonen } from '@/components/common/MeerTonen';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { leaveKolom, useKolom } from '@/hooks/useKolom';
import { useUnderDetails } from '@/hooks/useUnderDetails';
import { ParlementairVenster } from '@/components/parlementair/ParlementairVenster';
import { ParlementairRow } from '@/components/parlementair/ParlementairRow';
import { FilterGroup } from '@/components/common/FilterOptions';
import { MenuActionItem } from '@/components/nldd/ActionMenu';
import { useIsCompact, useIsPhone } from '@/hooks/useMediaQuery';
import {
  useParlementairItem,
  useParlementairItems,
  useTriggerParlementairImport,
  useReprocessParlementairItems,
} from '@/hooks/useParlementair';
import type { ParlementairStand } from '@/types';
import {
  PARLEMENTAIR_TYPE_LABELS,
  ALL_PARLEMENTAIR_TYPES,
} from '@/types';
import type { ReprocessResult } from '@/types';
import { PageToolbar } from '@/components/common/PageToolbar';
import { FilterSelect, FilterSlot } from '@/components/common/FilterSelect';
import { activeValue, activeValues } from '@/utils/activeFilters';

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

const statusFilters: { value: ParlementairStand | 'all'; label: string }[] = [
  { value: 'all', label: 'Alle statussen' },
  { value: 'nieuw', label: 'Nieuw' },
  { value: 'opgepakt', label: 'Opgepakt' },
  { value: 'niet_opgepakt', label: 'Niet opgepakt' },
  { value: 'reviewed', label: 'Beoordeeld' },
  { value: 'rejected', label: 'Afgewezen' },
  { value: 'out_of_scope', label: 'Niet voor ons' },
  { value: 'pending', label: 'In wachtrij' },
];

export function ParlementairPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const compact = useIsCompact();
  const highlightItemId = searchParams.get('item') || searchParams.get('motie');
  const [statusFilter, setStatusFilter] = useState<ParlementairStand | 'all'>(
    highlightItemId ? 'all' : 'nieuw'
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
  const { data, isLoading, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useParlementairItems(filters, enabledTypes.size > 0);
  // Without a type there is nothing to ask for, and the last answer still lingers.
  const listed = enabledTypes.size > 0 ? data?.pages.flat() ?? [] : [];
  const { shown, hasMore, auto, showMore } = useFirstRows(listed);

  // A link can point at an item further down than the first page.
  const listedItem = listed.find((item) => item.id === highlightItemId);
  const { data: linkedItem } = useParlementairItem(
    highlightItemId && !isLoading && !listedItem ? highlightItemId : undefined,
  );

  // An item opens in a window, and the URL says which: the back button then
  // closes the window instead of leaving the page.
  const openItem = highlightItemId ? listedItem ?? linkedItem : undefined;
  // The window keeps its content while it slides away.
  const [lastItem, setLastItem] = useState(openItem);
  if (openItem && openItem !== lastItem) setLastItem(openItem);
  const kolom = useKolom();
  const mayOpen = useUnderDetails(!!openItem);
  const showItem = (id: string) => {
    // Beside the list it is a choice in the page, not a step further.
    if (kolom) {
      leaveKolom(() => chooseItem(id));
      return;
    }
    setSearchParams((prev) => {
      prev.set('item', id);
      return prev;
    }, { state: { sheet: true } });
  };
  const chooseItem = (id: string) =>
    setSearchParams((prev) => {
      prev.delete('motie');
      prev.set('item', id);
      return prev;
    }, { replace: true });
  // Reviewing goes one after the other, so the column goes on by itself.
  const showNext = () => {
    const next = listed[listed.findIndex((item) => item.id === highlightItemId) + 1];
    if (kolom && next) chooseItem(next.id);
    else hideItem();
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

  const formatReprocessResult = (result: ReprocessResult, plural: string) => {
    if (result.total === 0) return `Geen ongekoppelde ${plural.toLowerCase()} om opnieuw te bekijken.`;
    const parts: string[] = [];
    if (result.matched > 0) parts.push(`${result.matched} gekoppeld`);
    if (result.out_of_scope > 0) parts.push(`${result.out_of_scope} niet voor ons`);
    if (result.skipped > 0) parts.push(`${result.skipped} overgeslagen`);
    return `${result.total} ${plural.toLowerCase()} opnieuw bekeken: ${parts.join(', ')}.`;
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
            showError('Opnieuw bekijken kan nu niet: er is geen taalmodel ingesteld.');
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
            showError('Opnieuw bekijken kan nu niet: er is geen taalmodel ingesteld.');
            return;
          }
          showSuccess(formatReprocessResult(result, plural));
        },
      });
    }
  };

  const canImport = usePermissions().hasPermission('parlementair:import');
  const eitherPending = triggerImport.isPending || reprocess.isPending;

  return (
    <nldd-container gap={isPhone ? '16' : '24'}>
      <PageToolbar
        search={{ value: searchInput, onChange: setSearchInput, label: 'Zoek in Kamerstukken' }}
        filters={
          <>
            <FilterSelect label="Status" value={statusFilter} onChange={(next) => setStatusFilter(next as ParlementairStand | 'all')} options={statusFilters} />
            {compact ? (
              <FilterGroup title="Type" value={enabledTypes} onChange={handleTypesChange} options={parlementairTypeOptions} allLabel="Alle typen" />
            ) : (
              <FilterSlot>
                <MultiSelect value={enabledTypes} onChange={handleTypesChange} options={parlementairTypeOptions} allLabel="Alle typen" />
              </FilterSlot>
            )}
          </>
        }
        active={[
          ...activeValue('Status', statusFilter === 'all' ? '' : statusFilter, () => setStatusFilter('all'), statusFilters),
          ...activeValues(enabledTypes, handleTypesChange, parlementairTypeOptions),
        ]}
        found={isLoading || isError || hasNextPage ? undefined : listed.length === 1 ? '1 Kamerstuk' : `${listed.length} Kamerstukken`}
        busy={eitherPending}
        actions={canImport ? [{ text: 'Haal nieuwe Kamerstukken op', icon: 'refresh', disabled: eitherPending, onSelect: () => triggerImport.mutate() }] : []}
        moreActions={canImport && (
          <nldd-menu-group text="Bekijk opnieuw">
            <MenuActionItem text="Alle Kamerstukken" disabled={eitherPending} onSelect={handleReprocessAll} />
            {REPROCESS_TYPES.map((t) => (
              <MenuActionItem key={t} text={REPROCESS_TYPE_PLURALS[t]} disabled={eitherPending} onSelect={() => handleReprocessType(t)} />
            ))}
          </nldd-menu-group>
        )}
      />

      {/* Content */}
      {isLoading ? (
        <LoadingSpinner padding="64" />
      ) : isError ? (
        <EmptyState
          title="De Kamerstukken zijn niet op te halen"
          description="Laad de pagina opnieuw."
        />
      ) : listed.length === 0 ? (
        <EmptyState
          title="Geen Kamerstukken gevonden"
          description={
            debouncedSearch || !allTypesSelected
              ? 'Geen Kamerstuk past bij deze zoekterm en filters.'
              : statusFilter === 'nieuw'
              ? 'Er kwam de laatste 30 dagen niets binnen dat nog niemand oppakte.'
              : 'Er zijn geen Kamerstukken met deze status.'
          }
        />
      ) : (
        <nldd-list appearance="box-base" accessible-label="Kamerstukken">
          {shown.map((item) => (
            <ParlementairRow
              key={item.id}
              item={item}
              showStatus={statusFilter === 'all'}
              huidig={kolom && item.id === highlightItemId}
              onOpen={() => showItem(item.id)}
            />
          ))}
        </nldd-list>
      )}

      {(hasMore || hasNextPage) && shown.length > 0 && (
        <MeerTonen
          zichtbaar={shown.length}
          wat="Kamerstukken"
          loading={isFetchingNextPage}
          auto={hasMore && auto}
          onMeer={() => {
            showMore();
            if (hasNextPage && !isFetchingNextPage && !(hasMore && auto)) void fetchNextPage();
          }}
        />
      )}

      {lastItem && (
        <ParlementairVenster key={lastItem.id} item={lastItem} open={kolom ? !!openItem : mayOpen} onClose={hideItem} onKlaar={showNext} kolom={kolom} />
      )}

      <ConfirmDialog
        open={!!reprocessConfirm}
        onClose={() => setReprocessConfirm(null)}
        onConfirm={executeReprocess}
        title="Opnieuw bekijken?"
        confirmLabel="Bekijk opnieuw"
        loading={reprocess.isPending}
      >
        {reprocessConfirm === '__all__'
          ? 'De assistent bekijkt alle Kamerstukken zonder koppeling opnieuw. Dit kan even duren.'
          : `De assistent bekijkt alle ongekoppelde ${(REPROCESS_TYPE_PLURALS[reprocessConfirm ?? ''] ?? reprocessConfirm ?? '').toLowerCase()} opnieuw. Dit kan even duren.`}
      </ConfirmDialog>
    </nldd-container>
  );
}
