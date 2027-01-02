import { useState } from 'react';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { useAddInitiatiefMember, useRemoveInitiatiefMember, useUpdateInitiatiefMemberRole } from '@/hooks/useInitiatieven';
import { INITIATIEF_ROL_LABELS } from '@/types';
import { opsomming } from '@/utils/tekst';
import { hoogsteRol, type TeamLid } from './team';

const rolNaam = (rol: string) => (INITIATIEF_ROL_LABELS[rol] ?? rol).toLowerCase();

/** Wat de gekozen eigen rol in de praktijk doet, naast de rol van de eenheid. */
function uitwerking(lid: TeamLid, keuze: string): string | null {
  if (!lid.viaRol) return null;
  const telt = hoogsteRol([keuze, lid.viaRol]);
  const begin = `Via ${opsomming(lid.via)} is ${lid.naam} al ${rolNaam(lid.viaRol)}.`;
  if (telt !== lid.viaRol) return `${begin} De hoogste rol telt, dus met deze keuze is ${lid.naam} ${rolNaam(telt)}.`;
  if (!keuze) return begin;
  return `${begin} De hoogste rol telt, dus deze eigen rol verandert daar nu niets aan.`;
}

/**
 * De rol van iemand in het team, voor iedereen hetzelfde venster. Het gaat om
 * de eigen rol: wat iemand via een eenheid is, wijzig je bij de eenheid. Het
 * venster zegt welke van de twee telt, want een lagere eigen rol doet niets.
 */
export function RolVenster({ initiatiefId, lid, laatsteEigenaar, onClose }: {
  initiatiefId: string;
  lid: TeamLid;
  /** De enige eigenaar, ook geen eenheid is het: die rol moet blijven. */
  laatsteEigenaar: boolean;
  onClose: () => void;
}) {
  const add = useAddInitiatiefMember();
  const update = useUpdateInitiatiefMemberRole();
  const remove = useRemoveInitiatiefMember();
  const huidig = lid.eigenRol ?? '';
  const [keuze, setKeuze] = useState(huidig);

  const opties = [
    // Zonder eenheid is geen rol hetzelfde als uit het team; dat staat in het menu.
    ...(lid.via.length > 0 ? [{ value: '', label: 'Geen eigen rol' }] : []),
    ...['viewer', 'contributor', 'eigenaar']
      .filter((rol) => rol !== 'viewer' || huidig === 'viewer')
      .map((value) => ({ value, label: INITIATIEF_ROL_LABELS[value] })),
  ];

  const save = async () => {
    const ids = { initiatiefId, personId: lid.id };
    try {
      if (!keuze) await remove.mutateAsync(ids);
      else await (huidig ? update : add).mutateAsync({ ...ids, rol: keuze });
      onClose();
    } catch {
      // De melding is al getoond; de keuze blijft staan.
    }
  };

  const uitleg = laatsteEigenaar
    ? `${lid.naam} is de enige eigenaar. Maak eerst iemand anders eigenaar.`
    : uitwerking(lid, keuze);

  return (
    <Modal
      form
      open
      onClose={onClose}
      dismissText="Annuleer"
      title={`Rol van ${lid.naam}`}
      size="sm"
      footer={
        <FormModalFooter
          onSubmit={() => void save()}
          submitLabel="Bewaar"
          isLoading={add.isPending || update.isPending || remove.isPending}
          disabled={keuze === huidig}
        />
      }
    >
      <nldd-container gap="16">
        <Select label={lid.viaRol ? 'Eigen rol' : 'Rol'} value={keuze} onChange={(e) => setKeuze(e.target.value)} options={opties} disabled={laatsteEigenaar} required />
        {uitleg && <nldd-text size="sm" color="secondary" aria-live="polite"><p>{uitleg}</p></nldd-text>}
        {lid.viaRol && !laatsteEigenaar && (
          <nldd-text size="sm" color="secondary"><p>De rol van een eenheid wijzig je onder Eenheden.</p></nldd-text>
        )}
      </nldd-container>
    </Modal>
  );
}
