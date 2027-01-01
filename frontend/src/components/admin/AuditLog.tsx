import { useOpenDing, type Ding, type DingSoort } from '@/hooks/useOpenDing';
import { PersonName } from '@/components/people/PersonName';
import { dienstverbandTekst, plaatsingWijzigingTekst } from '@/utils/dienstverband';
import { wijzigingTekst, type Wijzigingen } from '@/utils/bedragen';
import { useEffect, useRef, useState } from 'react';
import { useIsCompact, useMediaQuery } from '@/hooks/useMediaQuery';
import { useActivityFeed } from '@/hooks/useActivity';
import { EmptyState } from '@/components/common/EmptyState';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddActionText, NlddListItemButton } from '@/components/nldd/NlddLink';
import {
  Activity,
  EVENT_TYPE_LABELS,
  EVENT_TYPE_CATEGORY_LABELS,
  NODE_TYPE_LABELS,
  STAKEHOLDER_ROL_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from '@/types';
import { PageToolbar } from '@/components/common/PageToolbar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { activeValue } from '@/utils/activeFilters';

const PAGE_SIZE = 25;

const CATEGORY_OPTIONS = [
  { value: '', label: 'Alle categorieën' },
  ...Object.entries(EVENT_TYPE_CATEGORY_LABELS).map(([value, label]) => ({
    value,
    label,
  })),
];

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('nl-NL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Translate known values to Dutch display labels. */
function humanizeValue(key: string, value: unknown): string {
  const str = String(value);

  if (key === 'node_type') {
    return NODE_TYPE_LABELS[str as keyof typeof NODE_TYPE_LABELS] || str;
  }

  if (
    key === 'rol' ||
    key === 'old_rol' ||
    key === 'new_rol'
  ) {
    return STAKEHOLDER_ROL_LABELS[str] || str;
  }

  if (key === 'priority') {
    return (TASK_PRIORITY_LABELS as Record<string, string>)[str] || str;
  }

  if (key === 'old_status' || key === 'new_status') {
    return (TASK_STATUS_LABELS as Record<string, string>)[str] || str;
  }

  return str;
}

/** Presentable detail chips: label → display value. */
function buildChips(
  item: Activity,
): Array<{ label: string; value: string; highlight?: boolean }> {
  const d = item.details || {};
  const chips: Array<{ label: string; value: string; highlight?: boolean }> = [];

  // Node type
  if (d.node_type) {
    chips.push({
      label: 'Type',
      value: humanizeValue('node_type', d.node_type),
    });
  }

  // Person name (stakeholder events)
  if (d.person_naam) {
    chips.push({ label: 'Persoon', value: String(d.person_naam) });
  }

  // Roles
  if (d.rol) {
    chips.push({
      label: 'Rol',
      value: humanizeValue('rol', d.rol),
    });
  }
  if (d.old_rol && d.new_rol) {
    chips.push({
      label: 'Rol',
      value: `${humanizeValue('old_rol', d.old_rol)} → ${humanizeValue('new_rol', d.new_rol)}`,
    });
  }

  // Tag name
  if (d.tag_name) {
    chips.push({ label: 'Tag', value: String(d.tag_name) });
  }

  // Edge node titles
  if (d.from_node_title && d.to_node_title) {
    chips.push({
      label: 'Verbinding',
      value: `${d.from_node_title} → ${d.to_node_title}`,
    });
  }
  if (d.edge_type) {
    chips.push({ label: 'Type', value: String(d.edge_type) });
  }

  // Task-specific
  if (d.priority) {
    chips.push({
      label: 'Prioriteit',
      value: humanizeValue('priority', d.priority),
    });
  }
  if (d.assignee_naam) {
    chips.push({ label: 'Verantwoordelijke', value: String(d.assignee_naam) });
  }
  if (d.new_assignee_naam) {
    chips.push({
      label: 'Nieuwe verantwoordelijke',
      value: String(d.new_assignee_naam),
    });
  }

  // Status change
  if (d.old_status && d.new_status) {
    chips.push({
      label: 'Status',
      value: `${humanizeValue('old_status', d.old_status)} → ${humanizeValue('new_status', d.new_status)}`,
      highlight: true,
    });
  }

  // Old and new amounts of an opdracht
  if (d.wijzigingen) {
    for (const value of wijzigingTekst(d.wijzigingen as Wijzigingen)) {
      chips.push({ label: 'Wijziging', value, highlight: true });
    }
  }

  // Org placement
  if (d.organisatie_eenheid_naam) {
    chips.push({
      label: 'Eenheid',
      value: String(d.organisatie_eenheid_naam),
    });
  }
  if (d.dienstverband) {
    chips.push({
      label: 'Dienstverband',
      value: dienstverbandTekst(String(d.dienstverband), d.werkgever as string | undefined),
    });
  }
  if (d.plaatsing_wijzigingen) {
    for (const value of plaatsingWijzigingTekst(d.plaatsing_wijzigingen as Wijzigingen)) {
      chips.push({ label: 'Wijziging', value, highlight: true });
    }
  }

  if (d.email) {
    chips.push({ label: 'E-mailadres', value: String(d.email) });
  }

  // Import count
  if (d.count != null) {
    chips.push({ label: 'Aantal', value: String(d.count) });
  }

  return chips;
}

/** The name of what the activity is about, if it was recorded. */
function subjectOf(item: Activity): string | undefined {
  const d = item.details || {};
  const subject = d.title || d.titel || d.naam || d.name;
  return subject ? String(subject) : undefined;
}

/** In which detail the id stands of what an event is about, by the first part of its name. */
const DING: Record<string, { soort: DingSoort; key: string }> = {
  lead: { soort: 'lead', key: 'lead_id' },
  opdracht: { soort: 'opdracht', key: 'opdracht_id' },
  person: { soort: 'persoon', key: 'person_id' },
  organisatie: { soort: 'eenheid', key: 'organisatie_id' },
  samenwerkingsverband: { soort: 'samenwerkingsverband', key: 'samenwerkingsverband_id' },
  initiatief: { soort: 'initiatief', key: 'initiatief_id' },
  casus: { soort: 'casus', key: 'casus_id' },
};

/** What the activity is about, as far as it can be opened. What was deleted cannot. */
function dingOf({ task_id, node_id, event_type, details = {} }: Activity): Ding | undefined {
  const [kind, event] = event_type.split('.');
  if (event === 'deleted') return undefined;
  if (task_id && kind === 'task') return { soort: 'taak', id: task_id };
  const { soort, key } = DING[kind] ?? {};
  const id = key && details?.[key];
  const initiatief_id = details?.initiatief_id ? String(details.initiatief_id) : undefined;
  if (soort && id && (soort !== 'casus' || initiatief_id)) return { soort, id: String(id), initiatief_id };
  return node_id ? { soort: 'node', id: node_id } : undefined;
}

/** One activity in the phone list; the row opens what it is about. */
function ActivityListItem({ item }: { item: Activity }) {
  const openDing = useOpenDing().open;
  const ding = dingOf(item);
  const open = ding && (() => openDing(ding));
  const event = EVENT_TYPE_LABELS[item.event_type] || item.event_type;
  const subject = subjectOf(item);
  const details = buildChips(item).map((chip) => `${chip.label}: ${chip.value}`);
  const cells = (
    <>
      <nldd-text-cell
        overline={[formatDate(item.created_at), item.actor_naam].filter(Boolean).join(' · ')}
        text={subject ?? event}
        supporting-text={[...(subject ? [event] : []), ...details].join(' · ')}
      />
      {open && <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />}
    </>
  );
  return open ? (
    <NlddListItemButton onClick={open}>{cells}</NlddListItemButton>
  ) : (
    <nldd-list-item>{cells}</nldd-list-item>
  );
}

/** Render the details column. */
function DetailCell({ item }: { item: Activity }) {
  const { open } = useOpenDing();
  const chips = buildChips(item);
  const ding = dingOf(item);
  // Not every event kept the name; then there is still a way to what it is about.
  const subject = subjectOf(item) ?? (ding && 'Bekijken');

  return (
    <nldd-container gap="4">
      {subject && (
        ding ? (
          <NlddActionText text={subject} onClick={() => open(ding)} />
        ) : (
          <nldd-text weight="medium"><p>{subject}</p></nldd-text>
        )
      )}
      {chips.length > 0 && (
        <nldd-container layout="wrap" gap="6">
          {chips.map((chip, i) => (
            <nldd-tag
              key={i}
              size="sm"
              color={chip.highlight ? 'accent' : 'neutral'}
              text={`${chip.label}: ${chip.value}`}
            />
          ))}
        </nldd-container>
      )}
      {!subject && chips.length === 0 && <nldd-text color="secondary"><p>—</p></nldd-text>}
    </nldd-container>
  );
}

/** What was changed in the app, by whom and when. */
export function AuditLog() {
  const [page, setPage] = useState(0);
  const [category, setCategory] = useState('');
  const compact = useIsCompact();
  const isWide = useMediaQuery('(min-width: 1008px)');
  const paginationRef = useRef<HTMLElement>(null);

  const { data, isLoading, isError } = useActivityFeed({
    skip: page * PAGE_SIZE,
    limit: PAGE_SIZE,
    event_type: category || undefined,
  });

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;

  // Clamp page when totalPages shrinks (e.g. after applying a filter)
  useEffect(() => {
    if (totalPages > 0 && page >= totalPages) {
      setPage(totalPages - 1);
    }
  }, [totalPages, page]);

  useNlddEvent(paginationRef, 'page-change', (e) => {
    const detail = (e as CustomEvent<{ page?: number }>).detail;
    if (detail?.page) setPage(detail.page - 1);
  });

  const empty = isLoading ? (
      <nldd-inline-dialog variant="loading" text="Auditlog laden..." />
    ) : isError ? (
      <EmptyState icon="exclamation-triangle" title="Het auditlog is niet op te halen" />
    ) : category ? (
      <EmptyState
        icon="magnifier"
        title="Geen activiteit gevonden"
        description="Pas de categorie aan om andere activiteit te zien."
      />
    ) : (
      <EmptyState icon="inbox" title="Geen activiteit gevonden" />
    );

  const kiesCategorie = (value: string) => {
    setCategory(value);
    setPage(0);
  };

  return (
    <nldd-container gap="24" sm-gap="16">
      <PageToolbar
        {...(compact && data ? { note: <nldd-text color="secondary"><p>{data.total === 1 ? '1 regel' : `${data.total} regels`}</p></nldd-text> } : {})}
        filters={<FilterSelect label="Categorie" value={category} onChange={kiesCategorie} options={CATEGORY_OPTIONS} />}
        active={activeValue('Categorie', category, kiesCategorie, CATEGORY_OPTIONS)}
      />

      {/* A table on a wide screen, rows on anything narrower. */}
      {isWide ? (
        <nldd-table
          columns="160px 220px 160px minmax(240px,1fr)"
          accessible-label="Auditlog"
        >
          <nldd-table-row slot="header">
            <nldd-text-cell text="Tijdstip" />
            <nldd-text-cell text="Actie" />
            <nldd-text-cell text="Door" />
            <nldd-text-cell text="Details" />
          </nldd-table-row>
          {isLoading || isError || !data?.items.length ? null : (
            data.items.map((item) => (
              <nldd-table-row key={item.id}>
                <nldd-text-cell text={formatDate(item.created_at)} color="secondary" />
                <nldd-text-cell text={EVENT_TYPE_LABELS[item.event_type] || item.event_type} />
                <nldd-cell width="full"><PersonName id={item.actor_naam ? item.actor_id : undefined} naam={item.actor_naam || 'Niet vastgelegd'} size="md" /></nldd-cell>
                <nldd-cell>
                  <DetailCell item={item} />
                </nldd-cell>
              </nldd-table-row>
            ))
          )}
          <div slot="empty">{empty}</div>
        </nldd-table>
      ) : !data?.items.length ? (
        empty
      ) : (
        <nldd-list appearance="box-base" dividers="always" accessible-label="Auditlog">
          {data.items.map((item) => (
            <ActivityListItem key={item.id} item={item} />
          ))}
        </nldd-list>
      )}

      {/* Pagination. Stacked, so the pagination gets the full width: it is a
          size container that swaps its page buttons for a compact select
          below 400px, and inside a fit-content wrapper it had no width to
          measure, so the buttons ran off the side of a phone screen. */}
      {totalPages > 1 && (
        <nldd-container gap="8">
          <nldd-text size="sm" color="secondary">
            <p>{data?.total ?? 0} resultaten, pagina {page + 1} van {totalPages}</p>
          </nldd-text>
          <nldd-pagination ref={paginationRef} current={page + 1} total={totalPages} />
        </nldd-container>
      )}
    </nldd-container>
  );
}
