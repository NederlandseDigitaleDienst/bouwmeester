import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import type { StilstandSoort } from '@/components/common/stilstand';
import { useToast } from '@/contexts/ToastContext';
import { useCreateLeadActivity } from '@/hooks/useLeads';
import { LeadActivityType, type Lead } from '@/types';

/**
 * What someone chose under the weekly message in Mattermost. `LeadsRedirect`
 * passes it along: "nog actueel" becomes a note on the lead, the other two open
 * the window that asks what belongs to it.
 */
export function useLeadAntwoord(lead: Lead | undefined, zetStil: (soort: StilstandSoort) => void) {
  const location = useLocation();
  const navigate = useNavigate();
  const { showSuccess } = useToast();
  const { mutate } = useCreateLeadActivity();
  const gedaan = useRef(false);

  const state = location.state as { openLead?: string; antwoord?: string | null } | null;
  const antwoord = lead && state?.openLead === lead.id ? state.antwoord : null;

  useEffect(() => {
    if (!lead || !antwoord || gedaan.current) return;
    gedaan.current = true;
    // Out of the history entry first: a reload must not answer again.
    navigate(location, { replace: true, state: { ...state, antwoord: null } });
    if (lead.casus_id) return;
    if (antwoord === 'parkeren' && lead.stage !== 'koelkast') zetStil('koelkast');
    if (antwoord === 'sluiten' && lead.stage !== 'afgewezen') zetStil('afgewezen');
    if (antwoord === 'actueel') {
      mutate(
        { leadId: lead.id, data: { content: 'Nog actueel.', activity_type: LeadActivityType.NOTE } },
        { onSuccess: () => showSuccess('Genoteerd dat deze lead nog actueel is.') },
      );
    }
  }, [lead, antwoord, location, state, navigate, zetStil, mutate, showSuccess]);
}
