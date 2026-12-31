import { useRef, useState } from 'react';
import { useAccessRequests, useReviewAccessRequest } from '@/hooks/useAdmin';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import { LoadError } from '@/components/common/LoadError';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';

const STATUS_COLOR = {
  pending: 'warning',
  approved: 'success',
  denied: 'critical',
} as const;

const STATUS_LABEL: Record<string, string> = {
  pending: 'In afwachting',
  approved: 'Goedgekeurd',
  denied: 'Afgewezen',
};

type AccessRequest = NonNullable<ReturnType<typeof useAccessRequests>['data']>[number];

function formatRequestedAt(iso: string): string {
  return new Date(iso).toLocaleDateString('nl-NL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function StatusTag({ status }: { status: string }) {
  return (
    <nldd-tag
      text={STATUS_LABEL[status] ?? status}
      color={STATUS_COLOR[status as keyof typeof STATUS_COLOR] ?? 'neutral'}
      size="sm"
    />
  );
}

/** One request with everything known about it, and the decision on it. */
function AccessRequestSheet({ request, onClose }: { request: AccessRequest | null; onClose: () => void }) {
  const reviewRequest = useReviewAccessRequest();
  const [denyReason, setDenyReason] = useState('');
  const reasonRef = useRef<HTMLElement>(null);
  useNlddEvent(reasonRef, 'input', (e) => setDenyReason(eventValue(e)));
  useNlddValue(reasonRef, denyReason);

  const close = () => {
    setDenyReason('');
    onClose();
  };
  const pending = request?.status === 'pending';

  return (
    <Modal
      open={!!request}
      onClose={close}
      title={request?.naam ?? 'Toegangsverzoek'}
      placement="right"
      size="sm"
      footer={
        pending ? (
          <>
            <NlddButton
              text="Afwijzen"
              variant="destructive"
              disabled={reviewRequest.isPending}
              onClick={() =>
                reviewRequest.mutate(
                  { id: request.id, action: 'deny', deny_reason: denyReason.trim() || undefined },
                  { onSuccess: close },
                )
              }
            />
            <NlddButton
              text="Goedkeuren"
              disabled={reviewRequest.isPending}
              onClick={() => reviewRequest.mutate({ id: request.id, action: 'approve' }, { onSuccess: close })}
            />
          </>
        ) : undefined
      }
    >
      {request && (
        <nldd-container gap="24">
          <DetailMetadataGrid
            items={[
              { label: 'E-mailadres', value: request.email, span: 2 },
              { label: 'Aangevraagd', value: formatRequestedAt(request.requested_at) },
              { label: 'Status', value: STATUS_LABEL[request.status] ?? request.status },
              { label: 'Reden van afwijzing', value: request.deny_reason, span: 2 },
            ]}
          />
          {pending && (
            <nldd-form-field label="Reden bij afwijzen" optional>
              <nldd-text-field ref={reasonRef} />
            </nldd-form-field>
          )}
        </nldd-container>
      )}
    </Modal>
  );
}

export function AccessRequestManager() {
  const [filter, setFilter] = useState<string>('pending');
  const { data: requests, isLoading, isLoadingError, refetch } = useAccessRequests(filter === 'all' ? undefined : filter);
  const reviewRequest = useReviewAccessRequest();
  const isPhone = useIsPhone();
  const [opened, setOpened] = useState<AccessRequest | null>(null);
  const filterRef = useRef<HTMLElement>(null);

  useNlddEvent(filterRef, 'change', (e) => setFilter(eventValue(e)));

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isLoadingError) return <LoadError what="De verzoeken" onRetry={refetch} />;

  const empty = (
    <div slot="empty">
      <EmptyState
        icon="inbox"
        title={filter === 'pending' ? 'Geen openstaande verzoeken' : 'Geen verzoeken gevonden'}
        description={filter === 'pending' ? 'Bekijk "Alle" om eerder behandelde verzoeken te zien.' : undefined}
      />
    </div>
  );

  return (
    <nldd-container gap="16">
      <nldd-segmented-control
        ref={filterRef}
        accessible-label="Filter op status"
        value={filter}
        width={isPhone ? 'full' : undefined}
      >
        <nldd-segmented-control-item text="In afwachting" value="pending" />
        <nldd-segmented-control-item text="Alle" value="all" />
      </nldd-segmented-control>

      {isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Toegangsverzoeken">
          {requests?.map((req) => (
            <NlddListItemButton key={req.id} onClick={() => setOpened(req)}>
              <nldd-text-cell
                text={req.naam}
                supporting-text={`${req.email} · ${formatRequestedAt(req.requested_at)}`}
              />
              {filter === 'all' && (
                <nldd-cell width="fit-content"><StatusTag status={req.status} /></nldd-cell>
              )}
              <nldd-spacer-cell size="8" />
              <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
            </NlddListItemButton>
          ))}
          {empty}
        </nldd-list>
      ) : (
        <nldd-table
          columns="minmax(160px,1fr) minmax(200px,1fr) 140px 140px 96px"
          md-columns="1fr 1fr 140px 140px 96px"
          accessible-label="Toegangsverzoeken"
        >
          <nldd-table-row slot="header">
            <nldd-text-cell text="Naam" />
            <nldd-text-cell text="E-mailadres" />
            <nldd-text-cell text="Datum" />
            <nldd-text-cell text="Status" />
            <nldd-text-cell />
          </nldd-table-row>
          {requests?.map((req) => (
            <nldd-table-row key={req.id}>
              <nldd-title-cell text={req.naam} />
              <nldd-text-cell text={req.email} />
              <nldd-text-cell text={formatRequestedAt(req.requested_at)} color="secondary" />
              <nldd-cell width="full"><StatusTag status={req.status} /></nldd-cell>
              <nldd-cell width="full">
                {req.status === 'pending' && (
                  <nldd-container layout="row" gap="4" vertical-alignment="center">
                    <NlddIconButton
                      icon="check-mark"
                      accessibleLabel={`${req.naam} goedkeuren`}
                      variant="neutral-transparent"
                      size="sm"
                      onClick={() => reviewRequest.mutate({ id: req.id, action: 'approve' })}
                      disabled={reviewRequest.isPending}
                    />
                    <NlddIconButton
                      icon="close"
                      accessibleLabel={`${req.naam} afwijzen`}
                      variant="neutral-transparent"
                      size="sm"
                      onClick={() => setOpened(req)}
                    />
                  </nldd-container>
                )}
                {req.status === 'denied' && req.deny_reason && (
                  <NlddButton text="Reden" variant="neutral-transparent" size="sm" onClick={() => setOpened(req)} />
                )}
              </nldd-cell>
            </nldd-table-row>
          ))}
          {empty}
        </nldd-table>
      )}

      <AccessRequestSheet request={opened} onClose={() => setOpened(null)} />
    </nldd-container>
  );
}
