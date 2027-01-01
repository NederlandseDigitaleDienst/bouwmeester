import { StrictMode, useEffect } from 'react';
import { act, render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lead } from '@/types';

const mutate = vi.fn();
vi.mock('@/hooks/useLeads', () => ({ useCreateLeadActivity: () => ({ mutate }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showSuccess: vi.fn() }) }));

import { useLeadAntwoord } from './useLeadAntwoord';

const zetStil = vi.fn();
const zieState = vi.fn();

function Paneel({ lead }: { lead?: Lead }) {
  useLeadAntwoord(lead, zetStil);
  const { state } = useLocation();
  useEffect(() => {
    zieState(state);
  }, [state]);
  return null;
}

async function open(antwoord: string | null, lead: Partial<Lead> = {}, openLead = 'l1') {
  await act(async () => {
    render(
      <StrictMode>
        <MemoryRouter initialEntries={[{ pathname: '/initiatieven/i1', state: { openLead, antwoord } }]}>
          <Paneel lead={{ id: 'l1', stage: 'verkennen', ...lead } as Lead} />
        </MemoryRouter>
      </StrictMode>,
    );
  });
}

describe('antwoord op het weekbericht', () => {
  beforeEach(() => vi.clearAllMocks());

  it('nog actueel wordt één notitie, en na een herlaadbeurt niet nog een', async () => {
    await open('actueel');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toMatchObject({ leadId: 'l1', data: { content: 'Nog actueel.' } });
    expect(zieState.mock.lastCall?.[0]).toMatchObject({ antwoord: null });
  });

  it.each([
    ['parkeren', 'koelkast'],
    ['sluiten', 'afgewezen'],
  ])('%s opent het venster en wijzigt zelf niets', async (antwoord, soort) => {
    await open(antwoord);
    expect(zetStil).toHaveBeenCalledExactlyOnceWith(soort);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('doet niets zonder antwoord, met een casus, als hij al dicht is, of bij een andere lead', async () => {
    await open(null);
    await open('actueel', { casus_id: 'c1' });
    await open('sluiten', { stage: 'afgewezen' });
    await open('actueel', {}, 'l2');
    expect(zetStil).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });
});
