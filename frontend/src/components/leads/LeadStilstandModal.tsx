import { StilstandModal } from '@/components/common/StilstandModal';
import type { StilstandSoort } from '@/components/common/stilstand';
import type { Stilstand } from '@/types';

interface Props {
  soort: StilstandSoort;
  /** De titel van de lead, of hoeveel leads het zijn. */
  naam: string;
  al?: boolean;
  begin?: Partial<Stilstand>;
  onOpslaan: (stilstand: Stilstand) => Promise<unknown>;
  onClose: () => void;
}

/** Een lead zonder casus naar Koelkast of Afgewezen: eerst wie en waarom. */
export function LeadStilstandModal({ onOpslaan, ...props }: Props) {
  return (
    <StilstandModal
      wat="lead"
      onOpslaan={({ reden, door, verwacht_terug }) =>
        onOpslaan({ reden, door, ...(verwacht_terug ? { verwacht_terug } : {}) })
      }
      {...props}
    />
  );
}
