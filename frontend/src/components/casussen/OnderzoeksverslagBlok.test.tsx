import { waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import type { VraagVoorBuiten } from '@/types';
import { OnderzoeksverslagBlok } from './OnderzoeksverslagBlok';

const getVerslag = vi.fn();
vi.mock('@/api/issues', () => ({
  getVerslag: (...args: unknown[]) => getVerslag(...args),
  getVerslagDownloadUrl: () => '',
}));

const vraag = { id: 'v1', is_onderzoeksvraag: true, published_at: null } as VraagVoorBuiten;

describe('OnderzoeksverslagBlok', () => {
  it('biedt geen upload aan als het verslag niet kon worden geladen', async () => {
    getVerslag.mockRejectedValue(new Error('stuk'));
    renderWithProviders(
      <ToastProvider>
        <OnderzoeksverslagBlok issue={vraag} kanVrijgeven />
      </ToastProvider>,
    );
    await waitFor(() => expect(document.body.innerHTML).toContain('kon niet worden geladen'));
    expect(document.body.innerHTML).not.toContain('Nog geen verslag');
    expect(document.body.innerHTML).not.toContain('Uploaden');
  });
});
