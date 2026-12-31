import { StilstandModal } from '@/components/common/StilstandModal';
import { useWijsCasusAf, useZetInKoelkast } from '@/hooks/useCasussen';
import type { Casus } from '@/types';

interface Props {
  /** De casus waar het om gaat; null is dicht. */
  casus: Casus | null;
  onClose: () => void;
}

/**
 * Een casus in de koelkast zetten, of de gegevens bijwerken als hij er al in
 * staat. De fase blijft staan; de lead gaat mee naar Koelkast.
 */
export function KoelkastModal({ casus, onClose }: Props) {
  const zet = useZetInKoelkast();
  if (!casus) return null;
  return (
    <StilstandModal
      key={casus.id}
      soort="koelkast"
      wat="casus"
      naam={casus.title}
      al={!!casus.koelkast_sinds}
      begin={{ reden: casus.koelkast_reden, door: casus.koelkast_door, verwacht_terug: casus.koelkast_verwacht_terug }}
      uitleg="De casus ligt even stil. Hij houdt zijn fase en gaat daar verder als hij uit de koelkast komt. De lead gaat op het leadbord mee naar Koelkast."
      onOpslaan={(data) => zet.mutateAsync({ id: casus.id, data })}
      onClose={onClose}
    />
  );
}

/** Een casus afwijzen, of bijwerken waarom. Het werk blijft bewaard. */
export function AfwijzenModal({ casus, onClose }: Props) {
  const wijsAf = useWijsCasusAf();
  if (!casus) return null;
  return (
    <StilstandModal
      key={casus.id}
      soort="afgewezen"
      wat="casus"
      naam={casus.title}
      al={!!casus.afgewezen_sinds}
      begin={{ reden: casus.afgewezen_reden, door: casus.afgewezen_door }}
      uitleg="De casus stopt. Het werk blijft bewaard en je kunt hem later heropenen. De lead gaat op het leadbord mee naar Afgewezen."
      onOpslaan={({ reden, door }) => wijsAf.mutateAsync({ id: casus.id, data: { reden, door } })}
      onClose={onClose}
    />
  );
}
