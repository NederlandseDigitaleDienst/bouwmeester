import { kort } from '@/utils/tekst';
import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { useNavigate } from 'react-router-dom';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { useSamenwerkingsverbandDetail } from '@/contexts/SamenwerkingsverbandDetailContext';
import { usePermissions } from '@/hooks/usePermissions';
import { cellText } from '@/components/inbox/cellText';
import { previewText } from '@/utils/richtext';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { askBeforeLeaving } from '@/utils/leaving';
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

const ALL_RESULT_TYPES: SearchResultType[] = [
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
    return [formatOrganisatieType(result.subtitle), result.onderdeel_van].filter(Boolean).join(' · ');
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

export function useResultNavigation() {
  const navigate = useNavigate();
  const { openNodeDetail } = useNodeDetail();
  const { openTaskDetail } = useTaskDetail();
  const { openLeadDetail } = useLeadDetail();
  const { openPersonDetail } = usePersonDetail();
  const { openOpdrachtDetail } = useOpdrachtDetail();
  const { openSamenwerkingsverband } = useSamenwerkingsverbandDetail();

  return (result: SearchResult) => {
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
    } else if (result.result_type === 'samenwerkingsverband') {
      openSamenwerkingsverband(result.id);
    } else {
      askBeforeLeaving(() => navigate(result.url));
    }
  };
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
  const description = result.description ? cellText(kort(previewText(result.description), maxLength)) : '';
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

/**
 * The results in the `nldd-search`: a list per kind under its own title. The
 * arrow keys of the search go through all of them.
 */
export function SearchResultGroups({ data, onResultClick }: {
  data: SearchResponse | undefined;
  onResultClick: (result: SearchResult) => void;
}) {
  if (!data?.results.length) return null;
  return (
    <nldd-container gap="16">
      {Object.entries(groupResults(data.results)).map(([key, hits]) => {
        const type = key as SearchResultType;
        return (
          <nldd-container key={type} gap="8">
            <nldd-title size="display-6" heading-level={2} text={groupHeading(type, hits.length, data.counts[type])} />
            <nldd-list type="listbox" appearance="box-base" accessible-label={SEARCH_RESULT_TYPE_LABELS[type]}>
              {hits.map((result) => (
                <NlddListItemButton key={result.id} onClick={() => onResultClick(result)}>
                  <ResultCells result={result} maxLength={80} />
                </NlddListItemButton>
              ))}
            </nldd-list>
          </nldd-container>
        );
      })}
    </nldd-container>
  );
}
