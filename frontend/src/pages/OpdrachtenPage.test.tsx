import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { waitFor } from '@testing-library/react';

import { clickNldd, getByNlddText, renderWithProviders } from '@/test/utils';
import { ApiError } from '@/api/client';
import { OpdrachtenPage } from './OpdrachtenPage';

/**
 * In a new year someone has to confirm which year the amounts in FCC are about.
 * The button for that hangs on the right alone: with FCC out of reach, the one
 * who has it must not read that someone else has to do it.
 */

const getFccBegrotingsjaar = vi.fn();
const getFccAansluiting = vi.fn();
const getLastFccSync = vi.fn();
vi.mock('@/api/fcc', async (orig) => ({
  ...(await orig<typeof import('@/api/fcc')>()),
  getFccBegrotingsjaar: () => getFccBegrotingsjaar(),
  getFccAansluiting: () => getFccAansluiting(),
  getLastFccSync: () => getLastFccSync(),
}));

let magFcc = true;
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => magFcc, hasSystemPermission: () => magFcc }),
}));
vi.mock('@/hooks/useOpdrachten', () => ({
  useOpdrachten: () => ({ data: [], isLoading: false, isLoadingError: false, refetch: vi.fn() }),
  useMatchOpdrachtContactsBulk: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock('@/hooks/useOrganisatie', () => ({ useOrganisatieFlat: () => ({ data: [] }) }));
vi.mock('@/hooks/usePeople', () => ({ usePeople: () => ({ data: [] }) }));
vi.mock('@/hooks/useNodes', () => ({ useNodes: () => ({ data: [] }) }));
vi.mock('@/hooks/useMutationWithError', () => ({
  useMutationWithError: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock('@/contexts/OpdrachtDetailContext', () => ({ useOpdrachtDetail: () => ({ openOpdrachtDetail: vi.fn() }) }));
vi.mock('@/contexts/OpdrachtCreateContext', () => ({ useOpdrachtCreate: () => ({ openOpdrachtCreate: vi.fn() }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPerson: null }) }));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

const KNOP = 'Begrotingsjaar bevestigen';
const MELDING = 'Nog geen bedragen uit FCC voor 2027';

describe('OpdrachtenPage, begrotingsjaar van FCC', () => {
  beforeEach(() => {
    magFcc = true;
    getLastFccSync.mockResolvedValue({ last_synced_at: null, failing_since: null, reden: null });
    getFccBegrotingsjaar.mockResolvedValue({ fcc_jaar: 2026, huidig_jaar: 2027, wacht: true, gekoppeld: true });
    getFccAansluiting.mockRejectedValue(new ApiError(502, 'Bad Gateway', { detail: 'FCC weigert de toegang (code 401).' }));
  });

  it('offers the button while FCC is unreachable, and says so in the window', async () => {
    renderWithProviders(<OpdrachtenPage />);
    const knop = await waitFor(() => getByNlddText(KNOP));
    expect(getByNlddText('Bevestig eerst of FCC al op 2027 staat.')).toBeInTheDocument();
    clickNldd(knop);
    const venster = await waitFor(() => getByNlddText('FCC geeft geen bruikbaar antwoord'));
    expect(venster.getAttribute('supporting-text')).toContain('FCC weigert de toegang (code 401).');
  });

  it('says since when FCC cannot be read, and why', async () => {
    getLastFccSync.mockResolvedValue({
      last_synced_at: '2026-10-01T08:00:00Z',
      failing_since: '2026-10-02T08:00:00Z',
      reden: 'FCC weigert de toegang (code 401).',
    });
    renderWithProviders(<OpdrachtenPage />);
    const melding = await waitFor(() => getByNlddText('FCC is sinds 2 oktober 2026 niet te lezen'));
    expect(melding.getAttribute('supporting-text')).toContain('FCC weigert de toegang (code 401).');
  });

  it('tells someone without the right who does it', async () => {
    magFcc = false;
    renderWithProviders(<OpdrachtenPage />);
    await waitFor(() => getByNlddText(MELDING));
    expect(getByNlddText('Een systeembeheerder bevestigt eerst of FCC al op 2027 staat.')).toBeInTheDocument();
    expect(() => getByNlddText(KNOP)).toThrow();
  });
});
