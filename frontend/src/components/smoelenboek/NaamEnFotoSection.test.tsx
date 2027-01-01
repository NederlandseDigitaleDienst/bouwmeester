import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/utils';
import { NaamEnFotoSection } from './NaamEnFotoSection';
import { getMijnSmoelenboek, putMijnToestemming } from '@/api/smoelenboek';

vi.mock('@/api/smoelenboek', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/smoelenboek')>()),
  getMijnSmoelenboek: vi.fn(),
  putMijnToestemming: vi.fn(),
}));

const mijn = {
  kringen: [{ id: 'k', naam: 'Kring K', slug: 'k' }],
  toestemmingstekst: 'Te zien voor Kring K (Directie Nieuw).',
  toestemmingsversie: 'v2',
  heeft_foto: true,
  foto_versie: '1',
  toestemming_actueel: false,
  alleen_rol_tonen: false,
  privacykeuze_at: null,
  foto_herinnering: false,
};

describe('NaamEnFotoSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks for consent again after the circle grew, without a new upload', async () => {
    vi.mocked(getMijnSmoelenboek).mockResolvedValue(mijn);
    vi.mocked(putMijnToestemming).mockResolvedValue({ ...mijn, toestemming_actueel: true });
    const { container } = renderWithProviders(<NaamEnFotoSection onKlaar={() => {}} />);
    await waitFor(() => expect(container.querySelector(`nldd-checkbox-field[label="${mijn.toestemmingstekst}"]`)).toBeTruthy());
    // "Doorgaan" would only bring the same step back.
    expect(container.querySelector('nldd-button[text="Doorgaan"]')).toBeNull();
    fireEvent(
      container.querySelector(`nldd-checkbox-field[label="${mijn.toestemmingstekst}"]`)!,
      new CustomEvent('change', { detail: { checked: true } }),
    );
    const knop = () => container.querySelector('nldd-button[text="Toestemming geven"]')!;
    await waitFor(() => expect(knop().hasAttribute('disabled')).toBe(false));
    fireEvent.click(knop());
    await waitFor(() => expect(vi.mocked(putMijnToestemming).mock.calls[0][0]).toBe('v2'));
  });

  it('asks nothing when the consent still covers everyone', async () => {
    vi.mocked(getMijnSmoelenboek).mockResolvedValue({ ...mijn, toestemming_actueel: true });
    const { container } = renderWithProviders(<NaamEnFotoSection onKlaar={() => {}} />);
    await waitFor(() => expect(container.querySelector('nldd-button[text="Doorgaan"]')).toBeTruthy());
    expect(container.querySelector('nldd-button[text="Toestemming geven"]')).toBeNull();
    expect(screen.queryByText(mijn.toestemmingstekst)).toBeNull();
  });
});
