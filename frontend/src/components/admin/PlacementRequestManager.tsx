import { useState } from 'react';
import { PersonName } from '@/components/people/PersonName';
import { DingLink } from '@/components/common/DingLink';
import { usePendingPlacements, useApprovePlacement, useDenyPlacement } from '@/hooks/useOrgPlacements';
import { werktHierTekst } from '@/utils/dienstverband';
import { PlacementEditModal } from './PlacementEditModal';
import type { OrgPlacementRequest } from '@/api/orgPlacements';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { LoadError } from '@/components/common/LoadError';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';

function formatRequestedAt(iso: string): string {
  return new Date(iso).toLocaleDateString('nl-NL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "ODI (op opdracht)". */
const inDienstBij = ({ dienstverband, in_dienst_bij: werkgever }: OrgPlacementRequest) => {
  const werktHier = werktHierTekst(dienstverband, true)?.toLowerCase();
  return [werkgever?.naam ?? 'Niet ingevuld', werktHier && `(${werktHier})`].filter(Boolean).join(' ');
};

export function PlacementRequestManager() {
  const { data: requests, isLoading, isLoadingError, refetch } = usePendingPlacements();
  const approveRequest = useApprovePlacement();
  const denyRequest = useDenyPlacement();
  const isPhone = useIsPhone();
  const [denying, setDenying] = useState<OrgPlacementRequest | null>(null);
  const [opened, setOpened] = useState<OrgPlacementRequest | null>(null);
  const [editingRequest, setEditingRequest] = useState<OrgPlacementRequest | null>(null);

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isLoadingError) return <LoadError what="De teamverzoeken" onRetry={refetch} />;

  const empty = (
    <div slot="empty">
      <EmptyState icon="inbox" title="Geen openstaande teamverzoeken" />
    </div>
  );

  return (
    <nldd-container gap="16">
      <nldd-text size="sm" color="secondary">
        <p>
          Wie nieuw is, kiest bij het aanmelden waar die werkt en bij wie die in dienst is. Keur dat hier goed of wijs het af.
        </p>
      </nldd-text>

      {isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Openstaande teamverzoeken">
          {requests?.map((req) => (
            <NlddListItemButton key={req.id} onClick={() => setOpened(req)}>
              <nldd-text-cell
                text={req.person_naam}
                supporting-text={`${req.eenheid_naam} · ${formatRequestedAt(req.requested_at)}`}
              />
              <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
            </NlddListItemButton>
          ))}
          {empty}
        </nldd-list>
      ) : (
        <nldd-table
          columns="minmax(160px,1fr) minmax(160px,1fr) minmax(160px,1fr) 140px 96px"
          accessible-label="Openstaande teamverzoeken"
        >
          <nldd-table-row slot="header">
            <nldd-text-cell text="Naam" />
            <nldd-text-cell text="Werkt bij" />
            <nldd-text-cell text="In dienst bij" />
            <nldd-text-cell text="Datum" />
            <nldd-text-cell />
          </nldd-table-row>
          {requests?.map((req) => (
            <nldd-table-row key={req.id}>
              <nldd-cell width="full"><PersonName id={req.person_id} naam={req.person_naam} size="md" /></nldd-cell>
              <nldd-cell width="full">
                <nldd-container layout="row" gap="6" vertical-alignment="center">
                  <DingLink ding={{ soort: 'eenheid', id: req.organisatie_eenheid_id }} naam={req.eenheid_naam} />
                  <NlddIconButton
                    icon="pencil"
                    accessibleLabel="Verzoek wijzigen"
                    variant="neutral-transparent"
                    size="xs"
                    onClick={() => setEditingRequest(req)}
                  />
                </nldd-container>
              </nldd-cell>
              <nldd-text-cell
                text={inDienstBij(req)}
                color="secondary"
              />
              <nldd-text-cell
                text={formatRequestedAt(req.requested_at)}
                color="secondary"
              />
              <nldd-cell width="full">
                <nldd-container layout="row" gap="4" vertical-alignment="center">
                  <NlddIconButton
                    icon="check-mark"
                    accessibleLabel={`${req.person_naam} goedkeuren`}
                    variant="neutral-transparent"
                    size="sm"
                    onClick={() => approveRequest.mutate(req.id)}
                    disabled={approveRequest.isPending}
                  />
                  <NlddIconButton
                    icon="close"
                    accessibleLabel={`${req.person_naam} afwijzen`}
                    variant="neutral-transparent"
                    size="sm"
                    onClick={() => setDenying(req)}
                  />
                </nldd-container>
              </nldd-cell>
            </nldd-table-row>
          ))}
          {empty}
        </nldd-table>
      )}

      {/* Phone: the request as a sheet, with the decision at the bottom. */}
      <Modal
        open={!!opened}
        onClose={() => setOpened(null)}
        title={opened?.person_naam ?? 'Teamverzoek'}
        placement="right"
        size="sm"
        footer={
          <>
            <NlddButton
              text="Afwijzen"
              variant="destructive"
              disabled={denyRequest.isPending || approveRequest.isPending}
              onClick={() => {
                setDenying(opened);
                setOpened(null);
              }}
            />
            <NlddButton
              text="Goedkeuren"
              disabled={denyRequest.isPending || approveRequest.isPending}
              onClick={() => {
                if (opened) approveRequest.mutate(opened.id, { onSuccess: () => setOpened(null) });
              }}
            />
          </>
        }
      >
        {opened && (
          <nldd-container gap="24">
            <DetailMetadataGrid
              items={[
                { label: 'Persoon', value: <PersonName id={opened.person_id} naam={opened.person_naam} />, span: 2 },
                {
                  label: 'Werkt bij',
                  value: <DingLink ding={{ soort: 'eenheid', id: opened.organisatie_eenheid_id }} naam={opened.eenheid_naam} />,
                  span: 2,
                },
                { label: 'In dienst bij', value: inDienstBij(opened), span: 2 },
                { label: 'Aangevraagd', value: formatRequestedAt(opened.requested_at) },
              ]}
            />
            <NlddButton
              text="Verzoek wijzigen"
              startIcon="pencil"
              variant="secondary"
              onClick={() => {
                setEditingRequest(opened);
                setOpened(null);
              }}
            />
          </nldd-container>
        )}
      </Modal>

      <ConfirmDialog
        open={!!denying}
        onClose={() => setDenying(null)}
        onConfirm={() => {
          if (denying) denyRequest.mutate(denying.id, { onSettled: () => setDenying(null) });
        }}
        title="Teamverzoek afwijzen?"
        confirmLabel="Afwijzen"
        variant="danger"
        loading={denyRequest.isPending}
      >
        {`${denying?.person_naam ?? ''} wordt niet geplaatst bij ${denying?.eenheid_naam ?? ''}.`}
      </ConfirmDialog>

      <PlacementEditModal
        open={!!editingRequest}
        onClose={() => setEditingRequest(null)}
        request={editingRequest}
      />
    </nldd-container>
  );
}
