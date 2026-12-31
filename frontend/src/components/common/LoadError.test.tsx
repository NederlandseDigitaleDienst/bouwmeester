import { waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WhitelistManager } from '@/components/admin/WhitelistManager';
import { clickNldd, renderWithProviders } from '@/test/utils';

const { apiGet } = vi.hoisted(() => ({ apiGet: vi.fn() }));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  apiGet,
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));

it('does not show a failed request as an empty list, and tries again', async () => {
  apiGet.mockRejectedValueOnce(new Error('500')).mockResolvedValue([]);
  const { container } = renderWithProviders(<WhitelistManager />);
  const text = () => container.querySelector('nldd-inline-dialog')?.getAttribute('text');
  await waitFor(() => expect(text()).toBe('De toegangslijst kon niet worden geladen'));
  clickNldd(container.querySelector('nldd-button')!);
  await waitFor(() => expect(text()).toBe('Geen e-mailadressen op de toegangslijst'));
});
