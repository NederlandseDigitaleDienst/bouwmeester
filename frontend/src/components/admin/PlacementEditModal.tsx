import { useState, useEffect } from 'react';
import { Modal } from '@/components/common/Modal';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { CascadingOrgSelect } from '@/components/common/CascadingOrgSelect';
import { useUpdatePlacement } from '@/hooks/useOrgPlacements';
import type { OrgPlacementRequest } from '@/api/orgPlacements';
import { DienstverbandVelden } from '@/components/people/PlaatsingVelden';
import { dienstverbandData, type DienstverbandWaarden } from '@/components/people/plaatsing';
import { useFormCheck } from '@/hooks/useFormCheck';

interface PlacementEditModalProps {
  open: boolean;
  onClose: () => void;
  request: OrgPlacementRequest | null;
}

export function PlacementEditModal({ open, onClose, request }: PlacementEditModalProps) {
  const [selectedEenheidId, setSelectedEenheidId] = useState('');
  const [dienst, setDienst] = useState<DienstverbandWaarden>({ dienstverband: 'in_dienst', werkgever: null });
  const updatePlacement = useUpdatePlacement();

  useEffect(() => {
    if (request) {
      setSelectedEenheidId(request.organisatie_eenheid_id);
      setDienst({
        dienstverband: request.dienstverband,
        werkgever: request.werkgever_eenheid_id ? { id: request.werkgever_eenheid_id, naam: request.in_dienst_bij?.naam ?? '' } : null,
      });
    }
  }, [request]);

  const { errors, check } = useFormCheck({ eenheid: !selectedEenheidId && 'Er moet een eenheid gekozen zijn.' }, open);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!request || !check()) return;
    updatePlacement.mutate(
      { id: request.id, data: { organisatie_eenheid_id: selectedEenheidId, ...dienstverbandData(dienst) } },
      { onSuccess: onClose },
    );
  };

  return (
    <Modal
      form
      dismissText="Annuleer"
      open={open}
      onClose={onClose}
      title="Verzoek wijzigen"
      size="md"
      footer={
        <FormModalFooter
          onSubmit={handleSubmit}
          submitLabel="Bewaar"
          isLoading={updatePlacement.isPending}
        />
      }
    >
      <nldd-container gap="16">
        <nldd-text size="sm" color="secondary">
          <p>
            Zet goed waar deze persoon werkt en bij wie die in dienst is:{' '}
            <strong>{request?.person_naam}</strong>.
          </p>
        </nldd-text>
        <CascadingOrgSelect
          value={selectedEenheidId}
          onChange={setSelectedEenheidId}
          label="Werkt bij"
          error={errors.eenheid}
        />
        {selectedEenheidId && <DienstverbandVelden eenheidId={selectedEenheidId} value={dienst} onChange={setDienst} />}
      </nldd-container>
    </Modal>
  );
}
