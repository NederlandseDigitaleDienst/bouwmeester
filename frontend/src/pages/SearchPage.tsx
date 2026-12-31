import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSearch } from '@/hooks/useSearch';
import {
  ALL_RESULT_TYPES,
  FilterChips,
  SearchResultsList,
  TypeChecklist,
  useResultNavigation,
} from '@/components/search/SearchResults';
import { LoadError } from '@/components/common/LoadError';
import { FilterPanel } from '@/components/common/FilterPanel';
import { useIsCompact, useIsPhone } from '@/hooks/useMediaQuery';
import { usePermissions } from '@/hooks/usePermissions';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { SEARCH_TYPE_PERMISSIONS, type SearchResultType } from '@/types';

export function SearchPage() {
  // Also in the URL, so the results are still there after opening one and going
  // back. State stays the source for the field: the router updates later than a
  // keystroke, and a field that follows it drops letters. `replace`: a history
  // entry per keystroke would break the back button.
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';
  const [query, setQuery] = useState(urlQuery);
  const [activeTypes, setActiveTypes] = useState<SearchResultType[]>([]);
  const inputRef = useRef<HTMLElement>(null);
  const phone = useIsPhone();
  const compact = useIsCompact();
  const { hasPermission } = usePermissions();

  const allowedTypes = useMemo(
    () => ALL_RESULT_TYPES.filter((t) => hasPermission(SEARCH_TYPE_PERMISSIONS[t])),
    [hasPermission],
  );

  const filterTypes = activeTypes.length > 0 ? activeTypes : undefined;
  const { data, isLoading, isWaiting, isError, isFetched, refetch } = useSearch(query, filterTypes);

  const handleResultClick = useResultNavigation();

  const toggleType = useCallback((type: SearchResultType) => {
    setActiveTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
  }, []);

  useNlddEvent(
    inputRef,
    'input',
    useCallback((e: Event) => setQuery(eventValue(e)), []),
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      if (query !== urlQuery) setSearchParams(query ? { q: query } : {}, { replace: true });
    }, 300);
    return () => clearTimeout(timer);
  }, [query, urlQuery, setSearchParams]);

  // Focus on mount, same as the old input's `autoFocus`.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Focus search input on "/" key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        document.activeElement !== inputRef.current &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement) &&
        !(document.activeElement as HTMLElement)?.isContentEditable
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <nldd-container horizontal-alignment="center">
      <nldd-container max-width="768px" gap="24" sm-gap="16">
        {/* Below `lg` the filters are a button beside the field; wider, a row
            of toggles under it. */}
        <nldd-container layout={compact ? 'row' : 'stack'} gap={compact ? '8' : '24'} vertical-alignment={compact ? 'center' : 'top'}>
          <nldd-container {...(compact ? { grow: true, width: '0' } : {})}>
            <nldd-search-field
              ref={inputRef}
              value={query}
              placeholder={phone ? 'Zoeken' : 'Zoek op titel, naam, beschrijving, trefwoord...'}
              accessible-label="Zoeken"
            />
          </nldd-container>
          <FilterPanel activeCount={activeTypes.length}>
            {compact ? (
              <TypeChecklist activeTypes={activeTypes} onToggle={toggleType} allowedTypes={allowedTypes} />
            ) : (
              <FilterChips activeTypes={activeTypes} onToggle={toggleType} allowedTypes={allowedTypes} />
            )}
          </FilterPanel>
        </nldd-container>

        {/* Results */}
        {isError && !data ? (
          <LoadError what="De resultaten" onRetry={() => void refetch()} />
        ) : (
          <SearchResultsList
            query={query}
            data={data}
            isLoading={isLoading || (isWaiting && !data?.results.length)}
            isFetched={isFetched}
            onResultClick={handleResultClick}
          />
        )}
      </nldd-container>
    </nldd-container>
  );
}
