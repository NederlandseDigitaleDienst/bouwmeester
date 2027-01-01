import { cellText } from '@/components/inbox/cellText';
import { kort } from '@/utils/tekst';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { useNlddEvent } from '@/components/nldd/events';
import { useInitiatieven } from '@/hooks/useInitiatieven';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';
import { CreateInitiatiefModal } from '@/components/initiatieven/CreateInitiatiefModal';
import { initiatiefIconColor } from '@/components/initiatieven/initiatiefColors';
import { LeadIntakeDialog } from '@/components/leads/LeadIntakeDialog';
import { initiatiefPath } from '@/utils/initiatiefRoutes';
import { richTextToPlain } from '@/utils/richtext';
import { timeAgo } from '@/utils/dates';
import type { InitiatiefListItem } from '@/types';
import { EmptyState } from '@/components/common/EmptyState';
import { PageToolbar } from '@/components/common/PageToolbar';
import { isModifiedClick, NlddListItemLink } from '@/components/nldd/NlddLink';
import { useIntent } from '@/hooks/useIntent';
import { usePrepareInitiatief } from '@/hooks/usePrepare';
import { useIsPhone } from '@/hooks/useMediaQuery';

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function figures(initiatief: InitiatiefListItem): string {
  const parts = [
    initiatief.lead_count === 0
      ? 'nog geen leads'
      : `${initiatief.active_lead_count} actief van ${plural(initiatief.lead_count, 'lead', 'leads')}`,
    plural(initiatief.member_count, 'lid', 'leden'),
  ];
  if (initiatief.last_published_at) parts.push(`update ${timeAgo(initiatief.last_published_at)}`);
  return parts.join(' · ');
}

/**
 * An initiatief on the overview. `nldd-card href` renders a real `<a>`, so
 * middle-click and cmd-click open a tab; a plain click goes through the
 * router instead of a full page load.
 *
 * The figures say whether an initiatief is alive without opening it: active
 * leads first (the parked ones in koelkast or in the pocket do not count),
 * then who is on it, then when it last told the outside world something.
 */
function InitiatiefCard({ initiatief }: { initiatief: InitiatiefListItem }) {
  const ref = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const to = initiatiefPath(initiatief.id);

  const onClick = useCallback(
    (event: Event) => {
      if (isModifiedClick(event as MouseEvent)) return;
      event.preventDefault();
      navigate(to);
    },
    [navigate, to],
  );
  useNlddEvent(ref, 'click', onClick);
  const prepare = usePrepareInitiatief();
  useIntent(ref, () => prepare(initiatief.id));

  const description = richTextToPlain(initiatief.beschrijving);

  return (
    <nldd-card ref={ref} href={to} accessible-label={initiatief.naam}>
      <nldd-container gap="8" padding="16">
        <nldd-container layout="row" width="full" gap="8" vertical-alignment="center">
          <nldd-icon
            icon="chart-x-y-axis-line"
            size="40"
            tile
            color={initiatiefIconColor(initiatief.kleur)}
            aria-hidden="true"
          />
          <nldd-container grow width="0">
            <nldd-title size="display-6" heading-level={2} text={initiatief.naam} />
          </nldd-container>
          {initiatief.public_page_enabled && (
            <nldd-tag text="Publiek" icon="globe" color="lintblauw" size="sm" />
          )}
        </nldd-container>

        {description && (
          <nldd-text size="xs" color="secondary">
            <span>{kort(description)}</span>
          </nldd-text>
        )}

        {/* One line of figures. As separate icon-and-text rows each took a
            full-width line, because a row container without a width fills
            its parent, and the card grew three lines taller than its text. */}
        <nldd-text size="xs" color="secondary"><p>{figures(initiatief)}</p></nldd-text>
      </nldd-container>
    </nldd-card>
  );
}

/** The same on a phone, as a row that opens the next screen. */
function InitiatiefRow({ initiatief }: { initiatief: InitiatiefListItem }) {
  const description = richTextToPlain(initiatief.beschrijving);
  const prepare = usePrepareInitiatief();
  return (
    <NlddListItemLink to={initiatiefPath(initiatief.id)} onIntent={() => prepare(initiatief.id)}>
      <nldd-cell>
        <nldd-icon icon="chart-x-y-axis-line" size="40" tile color={initiatiefIconColor(initiatief.kleur)} aria-hidden="true" />
      </nldd-cell>
      <nldd-spacer-cell size="12" />
      <nldd-text-cell text={cellText(initiatief.naam)}>
        <p slot="supporting-text">
          {description && <>{kort(description)}<br /></>}
          {figures(initiatief)}
          {initiatief.public_page_enabled && <> <nldd-tag text="Publiek" icon="globe" color="lintblauw" size="sm" /></>}
        </p>
      </nldd-text-cell>
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="16" color="secondary" />
    </NlddListItemLink>
  );
}

/**
 * The initiatieven overview, and the menu's entry point. Each card opens the
 * initiatief's own page, whose first tab is its leads.
 */
export function InitiatievenPage() {
  const navigate = useNavigate();
  const { data: initiatieven = [], isLoading, isError, refetch } = useInitiatieven();
  const phone = useIsPhone();
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const shown = initiatieven.filter((i) => i.naam.toLowerCase().includes(query));

  // A file dropped here still becomes a lead; the intake dialog asks which
  // initiatief it belongs to.
  const { subscribe } = useGlobalFileDropContext();
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  useEffect(() => subscribe((files) => setDroppedFiles(files)), [subscribe]);

  return (
    <nldd-container gap={phone ? '16' : '24'}>
      <PageToolbar
        search={{ value: search, onChange: setSearch, label: 'Zoek in initiatieven' }}
        found={shown.length === 1 ? '1 initiatief' : `${shown.length} initiatieven`}
        add={{ text: 'Nieuw initiatief', onClick: () => setShowCreate(true) }}
      />

      {isLoading ? (
        <nldd-container layout="row" horizontal-alignment="center" padding="48">
          <LoadingSpinner />
        </nldd-container>
      ) : isError && initiatieven.length === 0 ? (
        <LoadError what="De initiatieven" onRetry={() => void refetch()} />
      ) : initiatieven.length === 0 ? (
        <nldd-container padding="48" horizontal-alignment="center">
          <nldd-text size="sm" color="secondary" horizontal-alignment="center">
            <p>Je bent nog bij geen enkel initiatief betrokken.</p>
          </nldd-text>
        </nldd-container>
      ) : shown.length === 0 ? (
        <EmptyState icon="magnifier" title="Geen initiatieven gevonden" description="Geen naam past bij deze zoekterm." />
      ) : phone ? (
        <nldd-list type="navigation" appearance="box-base" accessible-label="Initiatieven">
          {shown.map((initiatief) => (
            <InitiatiefRow key={initiatief.id} initiatief={initiatief} />
          ))}
        </nldd-list>
      ) : (
        <nldd-collection layout="grid" item-min-width="296px" gap="12">
          {shown.map((initiatief) => (
            <InitiatiefCard key={initiatief.id} initiatief={initiatief} />
          ))}
        </nldd-collection>
      )}

      {showCreate && (
        <CreateInitiatiefModal
          onClose={() => setShowCreate(false)}
          onCreated={(created) => {
            setShowCreate(false);
            navigate(initiatiefPath(created.id, 'instellingen'));
          }}
        />
      )}

      <LeadIntakeDialog
        open={droppedFiles.length > 0}
        onClose={() => setDroppedFiles([])}
        initialFiles={droppedFiles.length > 0 ? droppedFiles : undefined}
      />
    </nldd-container>
  );
}
