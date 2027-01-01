import { kort } from '@/utils/tekst';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { useInitiatieven } from '@/hooks/useInitiatieven';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';
import { CreateInitiatiefModal } from '@/components/initiatieven/CreateInitiatiefModal';
import { initiatiefIconColor } from '@/components/initiatieven/initiatiefColors';
import { LeadIntakeDialog } from '@/components/leads/LeadIntakeDialog';
import { initiatiefPath } from '@/utils/initiatiefRoutes';
import { richTextToPlain } from '@/utils/richtext';
import { timeAgo } from '@/utils/dates';
import type { InitiatiefListItem } from '@/types';
import { LijstLeeg } from '@/components/common/LijstLeeg';
import { PageToolbar } from '@/components/common/PageToolbar';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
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

/** An initiatief on the overview. The figures say whether it is alive without opening it. */
function InitiatiefRow({ initiatief }: { initiatief: InitiatiefListItem }) {
  const prepare = usePrepareInitiatief();
  return (
    <LijstRij
      titel={initiatief.naam}
      vooraan={
        <nldd-cell>
          <nldd-icon icon="lightbulb" size="40" tile color={initiatiefIconColor(initiatief.kleur)} aria-hidden="true" />
        </nldd-cell>
      }
      to={initiatiefPath(initiatief.id)}
      onIntent={() => prepare(initiatief.id)}
      feiten={[figures(initiatief)]}
      tekst={kort(richTextToPlain(initiatief.beschrijving), 100)}
      status={initiatief.public_page_enabled ? { tekst: 'Publiek', kleur: 'lintblauw' } : null}
    />
  );
}

/**
 * The initiatieven overview, and the menu's entry point. Each row opens the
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
        <LijstLeeg
          wat="initiatieven"
          icon="lightbulb"
          gefilterd={false}
          uitleg="Je ziet hier de initiatieven waar je bij hoort. Vraag een eigenaar om je toe te voegen, of begin zelf een initiatief."
        />
      ) : shown.length === 0 ? (
        <LijstLeeg wat="initiatieven" gefilterd />
      ) : (
        <Lijst rijen={shown} wat="initiatieven" label="Initiatieven">
          {(initiatief) => <InitiatiefRow key={initiatief.id} initiatief={initiatief} />}
        </Lijst>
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
