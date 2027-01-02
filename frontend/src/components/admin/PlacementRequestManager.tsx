import { useState } from 'react';
import { PersonName } from '@/components/people/PersonName';
import { DingLink } from '@/components/common/DingLink';
import { usePendingPlacements, useApprovePlacement, useDenyPlacement } from '@/hooks/useOrgPlacements';
import { werktHierTekst } from '@/utils/dienstverband';
import { PlacementEditModal } from './PlacementEditModal';
import type { OrgPlacementRequest } from '@/api/orgPlacements';
import { NlddButton } from '@/components/nldd/NlddButton';
import { LoadError } from '@/components/common/LoadError';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { formatDateShort, formatDateTimeShort } from '@/utils/dates';
import { eenheidNaam } from '@/utils/eenheid';

/** "ODI (op opdracht)". */
const inDienstBij = ({ dienstverband, in_dienst_bij: werkgever }: OrgPlacementRequest) => {
  const werktHier = werktHierTekst(dienstverband, true)?.toLowerCase();
  return [werkgever?.naam ?? 'Niet ingevuld', werktHier && `(${werktHier})`].filter(Boolean).join(' ');
};

export function PlacementRequestManager() {
  const { data: requests, isLoading, isLoadingError, refetch } = usePendingPlacements();
  const approveRequest = useApprovePlacement();
  const denyRequest = useDenyPlacement();
  const [denying, setDenying] = useState<OrgPlacementRequest | null>(null);
  const [opened, setOpened] = useState<OrgPlacementRequest | null>(null);
  const [editingRequest, setEditingRequest] = useState<OrgPlacementRequest | null>(null);

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isLoadingError) return <LoadError what="De teamverzoeken" onRetry={refetch} />;

  return (
    <nldd-container gap="16">
      <nldd-text size="sm" color="secondary">
        <p>
          Wie nieuw is, kiest bij het aanmelden waar die werkt en bij wie die in dienst is. Keur dat hier goed of wijs het af.
        </p>
      </nldd-text>

      {!requests?.length ? (
        <EmptyState icon="inbox" title="Geen openstaande teamverzoeken" />
      ) : (
        <Lijst rijen={requests} label="Openstaande teamverzoeken" wat="teamverzoeken">
          {(req) => (
            <LijstRij
              key={req.id}
              titel={req.person_naam}
              feiten={[eenheidNaam(req.eenheid_naam, req.onderdeel_van), req.in_dienst_bij ? `In dienst bij ${inDienstBij(req)}` : 'Werkgever niet ingevuld']}
              datum={{ tekst: formatDateShort(req.requested_at) }}
              onOpen={() => setOpened(req)}
              knop={{
                tekst: 'Goedkeuren',
                icon: 'check-mark',
                onClick: () => approveRequest.mutate(req.id),
                disabled: approveRequest.isPending,
              }}
              acties={[
                { text: 'Verzoek wijzigen', icon: 'pencil', onSelect: () => setEditingRequest(req) },
                { text: 'Afwijzen', icon: 'close', onSelect: () => setDenying(req) },
              ]}
            />
          )}
        </Lijst>
      )}

      {/* The whole request, with the decision at the bottom. */}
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
                { label: 'Persoon', value: <PersonName id={opened.person_id} naam={opened.person_naam} /> },
                {
                  label: 'Werkt bij',
                  value: <DingLink ding={{ soort: 'eenheid', id: opened.organisatie_eenheid_id }} naam={eenheidNaam(opened.eenheid_naam, opened.onderdeel_van)} />,
                },
                { label: 'In dienst bij', value: inDienstBij(opened) },
                { label: 'Aangevraagd', value: formatDateTimeShort(opened.requested_at) },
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
