import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { bevestigVertrek, getVertrokken, wijsVertrekAf, type Vertrek } from '@/api/vertrek';
import { ToastProvider } from '@/contexts/ToastContext';
import { clickNldd, getByNlddText, renderWithProviders } from '@/test/utils';
import { todayISO } from '@/utils/dates';
import { VertrokkenManager } from './VertrokkenManager';

vi.mock('@/hooks/useOpenDing', () => ({ useOpenDing: () => ({ open: vi.fn(), isOpen: () => false }), useGaNaar: () => vi.fn() }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));
vi.mock('@/api/vertrek', () => ({
  getVertrokken: vi.fn(),
  bevestigVertrek: vi.fn(async () => undefined),
  wijsVertrekAf: vi.fn(async () => undefined),
}));

const functie = (eenheid_id: string, eenheid_naam: string, functietitel: string | null = null) => ({
  eenheid_id, eenheid_naam, functietitel, sinds: '2026-01-01',
});

async function show(values: Partial<Vertrek> = {}) {
  vi.mocked(getVertrokken).mockResolvedValue([{
    id: 'v1',
    person_id: 'p1',
    naam: 'Kim Verzonnen',
    functie: 'directeur_generaal',
    kop: 'Kim Verzonnen stopt als DG',
    url: 'https://example.com/bericht',
    gepubliceerd: '2026-09-01',
    per: '2026-10-01',
    plaatsingen: [functie('e1', 'Ministerie van Proef')],
    leidt: [functie('e1', 'Ministerie van Proef'), functie('e2', 'DG Proef')],
    ...values,
  }]);
  renderWithProviders(<ToastProvider><VertrokkenManager /></ToastProvider>);
  await waitFor(() => expect(getByNlddText('Beëindig functies')).toBeInTheDocument());
}

describe('VertrokkenManager', () => {
  beforeEach(() => vi.clearAllMocks());

  it('laat de bron zien en wat er eindigt, en beëindigt met één klik', async () => {
    await show();
    const html = document.body.innerHTML;
    expect(html).toContain('Kim Verzonnen stopt als DG');
    expect(html.match(/text="Ministerie van Proef"/g)).toHaveLength(1);
    expect(html).toContain('text="DG Proef"');
    clickNldd(getByNlddText('Beëindig functies'));
    await waitFor(() => expect(bevestigVertrek).toHaveBeenCalledWith('v1', '2026-10-01'));
  });

  it('stelt vandaag voor als de bron geen datum noemt', async () => {
    await show({ per: null });
    expect(document.body.innerHTML).toContain('De bron noemt geen datum');
    clickNldd(getByNlddText('Beëindig functies'));
    await waitFor(() => expect(bevestigVertrek).toHaveBeenCalledWith('v1', todayISO()));
  });

  it('wijst af zonder iets te beëindigen', async () => {
    await show();
    clickNldd(getByNlddText('Klopt niet'));
    await waitFor(() => expect(wijsVertrekAf).toHaveBeenCalledWith('v1'));
    expect(bevestigVertrek).not.toHaveBeenCalled();
  });
});
