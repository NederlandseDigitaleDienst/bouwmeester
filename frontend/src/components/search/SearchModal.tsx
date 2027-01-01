import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useSearch } from '@/hooks/useSearch';
import { usePermissions } from '@/hooks/usePermissions';
import { eventValue, orUndef, useNlddEvent, useNlddOverlay, useNlddValue } from '@/components/nldd/events';
import {
  ALL_RESULT_TYPES,
  FilterChips,
  GroupedListboxRows,
  useResultNavigation,
} from './SearchResults';
import { SEARCH_TYPE_PERMISSIONS, type SearchResultType } from '@/types';

interface SearchModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Command palette, opened with "/". Rendered at the document root by
 * AppLayout, deliberately outside the split view (rule: overlays never sit as
 * a light-DOM sibling of the split view or they get slotted into the main
 * pane).
 *
 * `nldd-search` owns the window, the search field, the arrow keys, Enter to
 * follow the active result and Escape, which empties the field and then closes.
 * So there is no input, selected-index state or keydown listener here.
 */
function SearchWindow({ open, onClose }: SearchModalProps) {
  const [query, setQuery] = useState('');
  const [activeTypes, setActiveTypes] = useState<SearchResultType[]>([]);
  const searchRef = useRef<HTMLElement>(null);
  const { hasPermission } = usePermissions();

  const allowedTypes = useMemo(
    () => ALL_RESULT_TYPES.filter((t) => hasPermission(SEARCH_TYPE_PERMISSIONS[t])),
    [hasPermission],
  );

  const filterTypes = activeTypes.length > 0 ? activeTypes : undefined;
  const { data, isLoading: isFetchingFirst, isWaiting, isError } = useSearch(query, filterTypes);
  const results = data?.results ?? [];
  const isLoading = isFetchingFirst || (isWaiting && results.length === 0);

  const handleResultClick = useResultNavigation(onClose);

  const toggleType = useCallback((type: SearchResultType) => {
    setActiveTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
  }, []);

  // The filter buttons in the search send an `input` of their own, with their
  // type as value. Only the one of the field is a query.
  const handleSearchInput = useCallback((e: Event) => {
    if (e.target === searchRef.current) setQuery(eventValue(e));
  }, []);
  useNlddEvent(searchRef, 'input', handleSearchInput);
  useNlddValue(searchRef, query);

  // Mirror `open` onto the imperative API rather than mounting and unmounting
  // it, so the open and close animation plays.
  useNlddOverlay(searchRef, open, onClose);

  // Reset state when the modal opens.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveTypes([]);
  }, [open]);

  return (
    <nldd-search ref={searchRef} accessible-label="Zoeken" width="672px" loading={orUndef(isLoading)}>
      <FilterChips
        slot="filters"
        activeTypes={activeTypes}
        onToggle={toggleType}
        allowedTypes={allowedTypes}
      />

      {query.length < 2 ? (
        <nldd-inline-dialog slot="empty" text="Voer minimaal 2 tekens in om te zoeken." />
      ) : isError ? (
        <nldd-inline-dialog
          slot="empty"
          variant="alert"
          icon="exclamation-triangle"
          text="Zoeken is niet gelukt"
          supporting-text="Controleer je verbinding en probeer het opnieuw."
        />
      ) : (
        <nldd-inline-dialog slot="empty" text={`Geen resultaten voor "${query}"`} />
      )}

      <nldd-list type="listbox" appearance="box-base" accessible-label="Zoekresultaten">
        {!isLoading && <GroupedListboxRows results={results} onResultClick={handleResultClick} />}
      </nldd-list>
    </nldd-search>
  );
}

/** On a phone a window over the page is too cramped: the search page itself. */
function SearchPageInstead({ open, onClose }: SearchModalProps) {
  const navigate = useNavigate();
  // Once per opening: both callbacks can be new again before `open` is false.
  const gone = useRef(false);
  useEffect(() => {
    if (!open) gone.current = false;
    if (!open || gone.current) return;
    gone.current = true;
    onClose();
    navigate('/search');
  }, [open, onClose, navigate]);
  return null;
}

export function SearchModal(props: SearchModalProps) {
  return useIsPhone() ? <SearchPageInstead {...props} /> : <SearchWindow {...props} />;
}
