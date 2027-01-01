import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigationType } from 'react-router-dom';
import { Select } from '@/components/common/Select';
import { eventValue, orUndef, useNlddEvent, useNlddOverlay, useNlddValue } from '@/components/nldd/events';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useSearch } from '@/hooks/useSearch';
import { useSearchWindow } from '@/hooks/useSearchWindow';
import { SEARCH_RESULT_TYPE_LABELS, type SearchResultType } from '@/types';
import { SearchResultGroups, useResultNavigation, useSearchTypes } from './SearchResults';

/**
 * The one place to search, opened with "/" or the magnifier in the title bar.
 * Rendered at the document root by AppLayout, outside the split view, or it
 * would get slotted into the main pane.
 *
 * `nldd-search` owns the window (on a phone a sheet that opens together with
 * the keyboard), the field, the arrow keys, Enter to follow the active result,
 * and Escape, which empties the field and then closes.
 */
export function SearchWindow() {
  const { isOpen, query: linkedQuery, close } = useSearchWindow();
  const navigationType = useNavigationType();
  const phone = useIsPhone();
  const types = useSearchTypes();
  // Both stay when the window closes: going back from a result shows the same
  // results again, and the field selects its text when it opens.
  const [query, setQuery] = useState('');
  const [type, setType] = useState<SearchResultType | ''>('');
  const searchRef = useRef<HTMLElement>(null);

  const { data, isLoading, isWaiting, isError } = useSearch(query, type ? [type] : undefined);
  const openResult = useResultNavigation();

  // The filter in the search sends an `input` of its own. Only the one of the
  // field is a query.
  const handleInput = useCallback((e: Event) => {
    if (e.target === searchRef.current) setQuery(eventValue(e));
  }, []);
  useNlddEvent(searchRef, 'input', handleInput);
  useNlddValue(searchRef, query);
  useNlddOverlay(searchRef, isOpen, close);

  // A new search starts in everything; going back to one keeps the choice.
  useEffect(() => {
    if (!isOpen) return;
    const again = navigationType === 'POP';
    if (!again) setType('');
    if (linkedQuery) setQuery((typed) => (again && typed ? typed : linkedQuery));
  }, [isOpen, navigationType, linkedQuery]);

  return (
    <nldd-search ref={searchRef} accessible-label="Zoeken" width="672px" loading={orUndef(isLoading || isWaiting)}>
      <nldd-container slot="filters" max-width="240px">
        <Select
          aria-label="Soort"
          value={type}
          onChange={(e) => {
            setType(e.target.value as SearchResultType | '');
            // Back to the field for the arrow keys. Not on a phone, where the
            // keyboard would cover the results again.
            if (!phone) searchRef.current?.focus();
          }}
          options={[
            { value: '', label: 'Alle soorten' },
            ...types.map((t) => ({ value: t, label: SEARCH_RESULT_TYPE_LABELS[t] })),
          ]}
        />
      </nldd-container>

      {query.trim().length < 2 ? (
        <nldd-inline-dialog slot="empty" text="Typ minstens twee tekens" />
      ) : isError ? (
        <nldd-inline-dialog
          slot="empty"
          variant="alert"
          icon="exclamation-triangle"
          text="Zoeken is niet gelukt"
          supporting-text="Controleer je verbinding en probeer het opnieuw."
        />
      ) : (
        <nldd-inline-dialog slot="empty" text={`Niets gevonden voor "${query}"`} />
      )}

      <SearchResultGroups data={data} onResultClick={openResult} />
    </nldd-search>
  );
}
