import { Children, Fragment, isValidElement, useCallback, useRef, type ReactNode } from 'react';
import { ActionMenu, type MenuAction } from '@/components/nldd/ActionMenu';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useIsCompact, useIsPhone } from '@/hooks/useMediaQuery';
import { usePhoneAction } from '@/hooks/usePhoneAction';
import type { ActiveFilter } from '@/utils/activeFilters';
import { ResultCount, SearchField } from './FilterOptions';
import { FilterPanel } from './FilterPanel';

interface PageToolbarProps {
  /** `label` is the placeholder and the accessible name: "Zoek in corpus". */
  search?: { value: string; onChange: (value: string) => void; label: string };
  /** What goes first where there is nothing to search: a line of text, or the choice the page is about. */
  note?: ReactNode;
  /** `FilterSelect`s and other fields in a `FilterSlot`: in place, and in a sheet where there is no room. */
  filters?: ReactNode;
  /** What the filters are set to: a token each under the bar, with a cross to take it away. */
  active?: ActiveFilter[];
  /** What is left, "3 taken": shown while a search or filter narrows the list. */
  found?: string;
  /** A `SortMenu`, for a list that has more than one sensible order. */
  sort?: ReactNode;
  /** A `ViewToggle`. */
  view?: ReactNode;
  /** The occasional actions, behind the button with three dots. */
  actions?: MenuAction[];
  /** More in that same menu, such as an `nldd-menu-group`. */
  moreActions?: ReactNode;
  /** One of the actions is running. */
  busy?: boolean;
  /** What you add on this page. On a phone it is the plus in the title bar. */
  add?: { text: string; onClick: () => void } | false;
  /** In a window there is no title bar of the page to put the add button in: it stays here. */
  inWindow?: boolean;
}

function FilterToken({ text, onClear }: ActiveFilter) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'dismiss', onClear);
  return <nldd-token ref={ref} text={text} control="dismiss" />;
}

/** Which filters are on, not how many: one token per value. */
export function ActiveFilters({ active }: { active: ActiveFilter[] }) {
  if (active.length === 0) return null;
  return (
    <nldd-container layout="wrap" gap="8" vertical-alignment="center">
      {active.map((filter) => <FilterToken key={filter.text} {...filter} />)}
    </nldd-container>
  );
}

const FILTERS_IN_LINE = 2;

/** How many fields a caller passes, fragments looked through. */
function countFilters(node: ReactNode): number {
  return Children.toArray(node).reduce<number>((sum, child) => (
    sum + (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment ? countFilters(child.props.children) : 1)
  ), 0);
}

/**
 * The controls at the top of a page, in the same order and of the same height
 * everywhere: search, filters, order, view, other actions, add.
 *
 * Below `lg` it is one line: the search field and a square button for each of
 * the others, and on a phone the add button moves to the title bar. Every control is `md`; do not pass a size to what goes in here.
 *
 * Not an `nldd-toolbar`: that moves what does not fit into its overflow menu,
 * and a search field cannot work there, so on a tablet it was simply gone.
 */
export function PageToolbar({ search, note, filters, active = [], found, sort, view, actions = [], moreActions, busy, add, inWindow = false }: PageToolbarProps) {
  const phone = useIsPhone();
  const compact = useIsCompact();
  const onAdd = add ? add.onClick : undefined;
  usePhoneAction(add && !inWindow ? add.text : undefined, useCallback(() => onAdd?.(), [onAdd]));

  const searchField = search && (
    <SearchField value={search.value} onChange={search.onChange} placeholder={search.label} accessibleLabel={search.label} />
  );
  const menu = (actions.length > 0 || !!moreActions) && (
    <ActionMenu accessibleLabel="Meer acties" variant="secondary" loading={busy} actions={actions}>
      {moreActions}
    </ActionMenu>
  );

  const addButton = add && (phone ? (
    inWindow && <NlddIconButton icon="plus" accessibleLabel={add.text} variant="primary" onClick={add.onClick} />
  ) : (
    <NlddButton startIcon="plus" text={add.text} onClick={add.onClick} />
  ));

  const narrowed = (
    <>
      <ActiveFilters active={active} />
      {found && (active.length > 0 || !!search?.value.trim()) && <ResultCount text={found} />}
    </>
  );

  if (compact) {
    if (!search && !note && !filters && !sort && !view && !menu && !addButton) return null;
    return (
      <nldd-container gap="8">
        <nldd-container layout="row" gap="8" vertical-alignment="center">
          <nldd-container grow width="0">{searchField || note}</nldd-container>
          {filters && <FilterPanel activeCount={active.length}>{filters}</FilterPanel>}
          {sort}
          {view}
          {menu}
          {addButton}
        </nldd-container>
        {narrowed}
      </nldd-container>
    );
  }

  // More filters than fit beside the buttons go on a line of their own, all of
  // them: otherwise the last one ends up alone under the search field.
  const filtersBelow = countFilters(filters) > FILTERS_IN_LINE;

  return (
    <nldd-container gap="8">
      <nldd-container layout="wrap" gap="8" vertical-alignment={search || filters ? 'top' : 'center'}>
        <nldd-container grow width="320px" layout="wrap" gap="8" vertical-alignment="center">
          {searchField ? <nldd-container grow width="180px" max-width="280px">{searchField}</nldd-container> : note}
          {!filtersBelow && filters}
        </nldd-container>
        {(sort || view || menu || addButton) && (
          <nldd-container layout="row" width="fit-content" gap="8" vertical-alignment="center">
            {sort}
            {view}
            {menu}
            {addButton}
          </nldd-container>
        )}
      </nldd-container>
      {filtersBelow && <nldd-container layout="wrap" gap="8" vertical-alignment="center">{filters}</nldd-container>}
      {narrowed}
    </nldd-container>
  );
}
