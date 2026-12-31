import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Modal } from '@/components/common/Modal';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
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

/** The bar above a list on a phone: search, filters behind an icon, and the main action, on one line. */
export function ListTopBar({ search, onSearch, placeholder, filters, activeFilters = 0, children }: ListTopBarProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onSearch(eventValue(e)), [onSearch]));

  return (
    <nldd-container layout="row" gap="4" vertical-alignment="center">
      <nldd-container grow width="0">
        <nldd-search-field ref={ref} value={search} placeholder={placeholder} accessible-label={placeholder} />
      </nldd-container>
      {filters && (
        <>
          <NlddIconButton
            icon="filter"
            accessibleLabel={activeFilters > 0 ? `Filters, ${activeFilters} actief` : 'Filters'}
            variant={activeFilters > 0 ? 'accent-filled' : 'neutral-transparent'}
            onClick={() => setFiltersOpen(true)}
          />
          <Modal
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            title="Filters"
            placement="right"
            dismissText="Klaar"
          >
            <nldd-container gap="16">{filters}</nldd-container>
          </Modal>
        </>
      )}
      {children}
    </nldd-container>
  );
}
