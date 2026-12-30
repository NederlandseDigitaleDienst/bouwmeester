import { useNavigate } from 'react-router-dom';

import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import type { Lead } from '@/types';
import { initiatiefPath } from '@/utils/initiatiefRoutes';

/**
 * Uitleg als je een lead met een casus naar een andere kolom sleept: dat kan
 * niet, want de lead volgt de casus op de RegelReis. Met de weg daarheen.
 * Een lead zonder casus krijgt uitleg over Done: daar komt hij alleen met een
 * afgeronde casus.
 */
export function LeadVolgtCasusModal({ lead, onClose }: { lead: Lead | null; onClose: () => void }) {
  const navigate = useNavigate();
  if (!lead) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={lead.casus_id ? 'Deze lead volgt de RegelReis' : 'Done gaat via de RegelReis'}
      entityLabel={lead.title}
      footer={
        <>
          <NlddButton variant="secondary" onClick={onClose} text="Sluiten" />
          {lead.initiatief_id && lead.casus_id && (
            <NlddButton
              endIcon="arrow-right"
              text="Naar de casus"
              onClick={() => {
                onClose();
                navigate(`${initiatiefPath(lead.initiatief_id!, 'casussen')}?casus=${lead.casus_id}`);
              }}
            />
          )}
        </>
      }
    >
      <nldd-container gap="12">
        {lead.casus_id ? (
          <>
            <nldd-text size="sm">
              <p>
                Uit deze lead is een casus gestart. Daarom kun je hem hier niet meer verslepen: zijn kolom volgt de casus, zodat
                de twee borden hetzelfde zeggen.
              </p>
            </nldd-text>
            <nldd-text size="sm">
              <p>
                Pas de casus aan op de RegelReis, dan gaat de lead vanzelf mee. In de koelkast gaat hij naar Koelkast, bij
                afwijzen naar Afgewezen, en in de laatste fase naar Done.
              </p>
            </nldd-text>
          </>
        ) : (
          <nldd-text size="sm">
            <p>
              Een lead komt in Done als zijn casus op de RegelReis is afgerond. Uit deze lead is nog geen casus gestart. Zet
              hem in In the pocket en start daar een casus.
            </p>
          </nldd-text>
        )}
      </nldd-container>
    </Modal>
  );
}
