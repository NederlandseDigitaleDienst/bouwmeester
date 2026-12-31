import { useCallback, useRef, type ReactNode } from 'react';
import { FilterPanel } from '@/components/common/FilterPanel';
import { eventValue, useNlddEvent } from '@/components/nldd/events';

interface ListTopBarProps {
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  /** The filter fields, shown in a sheet. They work at once; there is nothing to apply. */
  filters?: ReactNode;
  /** How many filters differ from their default. */
  activeFilters?: number;
  /** Buttons after the filter button, such as a plus. */
  children?: ReactNode;
}

/** The bar above a list on a phone: search, filters behind a button, and the main action, on one line. */
export function ListTopBar({ search, onSearch, placeholder, filters, activeFilters = 0, children }: ListTopBarProps) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onSearch(eventValue(e)), [onSearch]));

  return (
    <nldd-container layout="row" gap="8" vertical-alignment="center">
      <nldd-container grow width="0">
        <nldd-search-field ref={ref} value={search} placeholder={placeholder} accessible-label={placeholder} />
      </nldd-container>
      {filters && <FilterPanel activeCount={activeFilters}>{filters}</FilterPanel>}
      {children}
    </nldd-container>
  );
}
