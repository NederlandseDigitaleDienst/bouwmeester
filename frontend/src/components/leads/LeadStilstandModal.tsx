import { StilstandModal } from '@/components/common/StilstandModal';
import type { StilstandSoort } from '@/components/common/stilstand';
import type { Stilstand } from '@/types';
import { LeadSluitenModal } from './LeadSluitenModal';

interface Props {
  soort: StilstandSoort;
  /** De titel van de lead, of hoeveel leads het zijn. */
  naam: string;
  al?: boolean;
  begin?: Partial<Stilstand>;
  onOpslaan: (stilstand: Stilstand) => Promise<unknown>;
  onClose: () => void;
}

/** Een lead zonder casus naar Koelkast (eerst wie en waarom) of sluiten (wat kwam eruit). */
export function LeadStilstandModal({ soort, onOpslaan, ...props }: Props) {
  if (soort === 'afgewezen') return <LeadSluitenModal onOpslaan={onOpslaan} {...props} />;
  return (
    <StilstandModal
      soort={soort}
      wat="lead"
      onOpslaan={({ reden, door, verwacht_terug }) =>
        onOpslaan({ reden, door, ...(verwacht_terug ? { verwacht_terug } : {}) })
      }
      {...props}
    />
  );
}
