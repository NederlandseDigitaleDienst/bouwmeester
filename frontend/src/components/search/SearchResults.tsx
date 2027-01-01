import { kort } from '@/utils/tekst';
import { Fragment, useCallback, useMemo, useRef } from 'react';
import DOMPurify from 'dompurify';
import { useNavigate } from 'react-router-dom';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { usePermissions } from '@/hooks/usePermissions';
import { cellText } from '@/components/inbox/cellText';
import { richTextToPlain } from '@/utils/richtext';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import {
  SEARCH_RESULT_TYPE_LABELS,
  NODE_TYPE_LABELS,
  NODE_STATUS_LABELS,
  TASK_STATUS_LABELS,
  formatOrganisatieType,
  PARLEMENTAIR_TYPE_LABELS,
  LEAD_STAGE_LABELS,
  SAMENWERKINGSVERBAND_TYPE_LABELS,
  SEARCH_TYPE_PERMISSIONS,
  formatFunctie,
  type SearchResultType,
  type SearchResult,
  type SearchResponse,
} from '@/types';

export const ALL_RESULT_TYPES: SearchResultType[] = [
  // In the order of the menu.
  'task',
  'initiatief',
  'lead',
  'casus',
  'issue',
  'initiatief_update',
  'corpus_node',
  'parlementair_item',
  'opdracht',
  'organisatie_eenheid',
  'samenwerkingsverband',
  'person',
  'tag',
];

/** The types this person can find something of. */
export function useSearchTypes(): SearchResultType[] {
  const { hasPermission } = usePermissions();
  return useMemo(
    () => ALL_RESULT_TYPES.filter((type) => {
      const permission = SEARCH_TYPE_PERMISSIONS[type];
      return permission === null || hasPermission(permission);
    }),
    [hasPermission],
  );
}

const SUBTITLE_LABEL_MAPS: Partial<
  Record<SearchResultType, Record<string, string>>
> = {
  corpus_node: { ...NODE_TYPE_LABELS, ...NODE_STATUS_LABELS },
  task: TASK_STATUS_LABELS,
  parlementair_item: PARLEMENTAIR_TYPE_LABELS,
  lead: LEAD_STAGE_LABELS as Record<string, string>,
  samenwerkingsverband: SAMENWERKINGSVERBAND_TYPE_LABELS,
};

function formatSubtitle(result: SearchResult): string | undefined {
  if (!result.subtitle) return undefined;
  if (result.result_type === 'person') {
    return formatFunctie(result.subtitle);
  }
  if (result.result_type === 'organisatie_eenheid') {
    return formatOrganisatieType(result.subtitle);
  }
  if (result.result_type === 'opdracht') {
    return `Begrotingsjaar ${result.subtitle}`;
  }
  const map = SUBTITLE_LABEL_MAPS[result.result_type];
  return map?.[result.subtitle] ?? result.subtitle;
}

function groupResults(results: SearchResult[]) {
  return results.reduce(
    (groups, result) => {
      const key = result.result_type;
      if (!groups[key]) groups[key] = [];
      groups[key].push(result);
      return groups;
    },
    {} as Record<string, SearchResult[]>,
  );
}

/** "Taak (3)", or "Taak (5 van 40)" when the rest did not fit. */
function groupHeading(type: SearchResultType, shown: number, found = shown) {
  return `${SEARCH_RESULT_TYPE_LABELS[type]} (${found > shown ? `${shown} van ${found}` : shown})`;
}

export function useResultNavigation(onNavigated?: () => void) {
  const navigate = useNavigate();
  const { openNodeDetail } = useNodeDetail();
  const { openTaskDetail } = useTaskDetail();
  const { openLeadDetail } = useLeadDetail();
  const { openPersonDetail } = usePersonDetail();
  const { openOpdrachtDetail } = useOpdrachtDetail();

  return (result: SearchResult) => {
    onNavigated?.();
    if (result.result_type === 'corpus_node') {
      openNodeDetail(result.id);
    } else if (result.result_type === 'task') {
      openTaskDetail(result.id);
    } else if (result.result_type === 'lead') {
      openLeadDetail(result.id);
    } else if (result.result_type === 'person') {
      openPersonDetail(result.id);
    } else if (result.result_type === 'opdracht') {
      openOpdrachtDetail(result.id);
    } else {
      navigate(result.url);
    }
  };
}

function TypeCheckRow({ type, checked, onToggle }: { type: SearchResultType; checked: boolean; onToggle: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', onToggle);
  return (
    <nldd-list-item ref={ref} checkbox checked={orUndef(checked)}>
      <nldd-cell>
        <nldd-checkbox decorative checked={orUndef(checked)} />
      </nldd-cell>
      <nldd-spacer-cell size="12" />
      <nldd-text-cell text={SEARCH_RESULT_TYPE_LABELS[type]} />
    </nldd-list-item>
  );
}

/** The same choice as FilterChips, as rows for the filter sheet on a phone. */
export function TypeChecklist({ activeTypes, onToggle, allowedTypes }: Omit<FilterChipsProps, 'slot'>) {
  return (
    <nldd-list accessible-label="Zoek in">
      {(allowedTypes ?? ALL_RESULT_TYPES).map((type) => (
        <TypeCheckRow
          key={type}
          type={type}
          checked={activeTypes.includes(type)}
          onToggle={() => onToggle(type)}
        />
      ))}
    </nldd-list>
  );
}

interface FilterChipsProps {
  activeTypes: SearchResultType[];
  onToggle: (type: SearchResultType) => void;
  allowedTypes?: SearchResultType[];
  /** Lets a caller place the group in a slot of its parent, e.g. a list's toolbar. */
  slot?: string;
}

export function FilterChips({
  activeTypes,
  onToggle,
  allowedTypes,
  slot,
}: FilterChipsProps) {
  const visibleTypes = allowedTypes ?? ALL_RESULT_TYPES;
  const ref = useRef<HTMLElement>(null);

  // Each nldd-toggle-button fires its own `change` ({ selected, value }), which
  // bubbles to the group; `value` is the SearchResultType that was toggled.
  const handleChange = useCallback(
    (event: Event) => {
      const value = (event as CustomEvent<{ value?: string }>).detail?.value;
      if (value) onToggle(value as SearchResultType);
    },
    [onToggle],
  );
  useNlddEvent(ref, 'change', handleChange);

  return (
    <nldd-toggle-button-group
      ref={ref}
      type="checkbox"
      size="sm"
      accessible-label="Zoek in"
      {...(slot ? { slot } : {})}
    >
      {visibleTypes.map((type) => (
        // `selected` means "you picked this one", so an empty filter leaves
        // every button unselected rather than marking them all. Treating "no
        // filter" as "all selected" painted the whole row solid and left no
        // visible difference once you actually chose a type.
        <nldd-toggle-button
          key={type}
          value={type}
          text={SEARCH_RESULT_TYPE_LABELS[type]}
          selected={orUndef(activeTypes.includes(type))}
        />
      ))}
    </nldd-toggle-button-group>
  );
}

/**
 * A single search hit inside the command-palette listbox.
 *
 * Rendered as an `nldd-list-item` option: the list's own search input drives
 * ArrowUp/Down/Home/End/Enter, and Enter triggers this row's inner action
 * (the button `onClick` below) without DOM focus ever leaving the input — see
 * `nldd-list type="listbox"` in list.js.
 */
function ResultItem({ result, onClick }: { result: SearchResult; onClick: () => void }) {
  return (
    <NlddListItemButton onClick={onClick}>
      <ResultCells result={result} maxLength={80} />
    </NlddListItemButton>
  );
}

/**
 * The cells of a hit. No type here: the rows stand under a heading that names
 * it.
 */
function ResultCells({ result, maxLength }: { result: SearchResult; maxLength: number }) {
  // A highlight is a passage from the description with the hits marked, so the
  // two together show the same text twice.
  const highlight = (result.highlights ?? []).find((h) => h.includes('<mark>'));
  const subtitle = formatSubtitle(result);
  const description = result.description ? cellText(kort(richTextToPlain(result.description), maxLength)) : '';
  return (
    <>
      <nldd-text-cell
        text={cellText(result.title)}
        {...(subtitle ? { overline: cellText(subtitle) } : {})}
        {...(!highlight && description ? { 'supporting-text': description } : {})}
      >
        {highlight && (
          <nldd-text slot="supporting-text">
            <p dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(highlight, { ALLOWED_TAGS: ['mark'] }) }} />
          </nldd-text>
        )}
      </nldd-text-cell>
    </>
  );
}

interface SearchResultsListProps {
  query: string;
  data: SearchResponse | undefined;
  isLoading: boolean;
  isFetched: boolean;
  onResultClick: (result: SearchResult) => void;
}

/**
 * Full-page results (SearchPage): a list per type, no listbox semantics.
 * The command-palette rendering for SearchModal's `nldd-list type="listbox"`
 * lives in `ResultItem` / `GroupedListboxRows` instead, since a listbox owns
 * its own search field and active-option handling that this page doesn't use.
 */
export function SearchResultsList({ query, data, isLoading, isFetched, onResultClick }: SearchResultsListProps) {
  const results = data?.results ?? [];
  const total = data?.total ?? results.length;
  const grouped = groupResults(results);

  if (isLoading) {
    return (
      <nldd-container padding-block="32">
        <LoadingSpinner />
      </nldd-container>
    );
  }

  if (query.length >= 2 && isFetched && results.length === 0) {
    return (
      <EmptyState
        icon="question-mark-circle"
        title="Geen resultaten"
        description={`Geen resultaten gevonden voor "${query}". Probeer een andere zoekterm.`}
      />
    );
  }

  if (results.length > 0) {
    return (
      <nldd-container gap="24">
        <nldd-text size="sm" color="secondary">
          <p>{total} {total === 1 ? 'resultaat' : 'resultaten'} voor &ldquo;{data?.query ?? query}&rdquo;</p>
        </nldd-text>
        {Object.entries(grouped).map(([resultType, groupResults]) => (
          <nldd-container key={resultType} gap="8">
            <nldd-title
              size="display-6"
              heading-level={2}
              text={groupHeading(resultType as SearchResultType, groupResults.length, data?.counts[resultType as SearchResultType])}
            />
            <nldd-list
              appearance="box-base"
              accessible-label={`Resultaten: ${SEARCH_RESULT_TYPE_LABELS[resultType as SearchResultType]}`}
            >
              {groupResults.map((result) => (
                <NlddListItemButton
                  key={`${result.result_type}-${result.id}`}
                  onClick={() => onResultClick(result)}
                >
                  <ResultCells result={result} maxLength={160} />
                  <nldd-spacer-cell size="8" />
                  <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
                </NlddListItemButton>
              ))}
            </nldd-list>
          </nldd-container>
        ))}
      </nldd-container>
    );
  }

  if (query.length < 2 && !isFetched) {
    return (
      <nldd-container padding-top="24">
        <EmptyState
          icon="magnifier"
          title="Zoek in heel Bouwmeester"
          description="Initiatieven, leads, casussen, taken, Corpus, Kamerstukken, opdrachten, organisaties en personen. Voer minimaal 2 tekens in."
        />
      </nldd-container>
    );
  }

  return null;
}

/**
 * Grouped rows for the command-palette listbox (SearchModal): a plain-text
 * group label between runs of `nldd-list-item` options, all inside the same
 * `nldd-list type="listbox"` so arrow-key navigation and the active option
 * span every group. `nldd-list` has no built-in group heading for listbox
 * rows, and its keyboard/active-option logic queries `:scope > nldd-list-item`
 * directly, so the label has to sit as a direct-child sibling of the items
 * rather than wrap them in a container div — that would hide them from it.
 */
export function GroupedListboxRows({
  results,
  counts,
  onResultClick,
}: {
  results: SearchResult[];
  counts?: SearchResponse['counts'];
  onResultClick: (result: SearchResult) => void;
}) {
  const grouped = groupResults(results);
  return (
    <>
      {Object.entries(grouped).map(([resultType, groupResults]) => (
        <Fragment key={resultType}>
          {/* Must stay a direct-child sibling of the nldd-list-item rows (see
              the function doc above), so this can't be an nldd-container
              either — the list's listbox logic queries `:scope > nldd-list-item`
              and any wrapper here is invisible to it the same way a div is. The
              padding stays on the plain div. */}
          <nldd-container padding-inline="20" padding-top="12" padding-bottom="4" role="presentation">
            <nldd-text size="xs" weight="medium" color="secondary">
              <p>{groupHeading(resultType as SearchResultType, groupResults.length, counts?.[resultType as SearchResultType])}</p>
            </nldd-text>
          </nldd-container>
          {groupResults.map((result) => (
            <ResultItem
              key={`${result.result_type}-${result.id}`}
              result={result}
              onClick={() => onResultClick(result)}
            />
          ))}
        </Fragment>
      ))}
    </>
  );
}
