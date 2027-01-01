import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, waitFor } from '@testing-library/react';
import { clickNldd, getByNlddLabel, getByNlddText, renderWithProviders, uitklapRij } from '@/test/utils';
import { ToastProvider } from '@/contexts/ToastContext';
import { ApiKeySettings } from './ApiKeySettings';

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));
vi.mock('@/api/client', async (original) => ({ ...(await original<typeof import('@/api/client')>()), ...api }));

const KEY = {
  id: 'k1',
  naam: 'mailworks',
  hint: 'ab12',
  created_at: '2026-12-31T10:00:00Z',
  expires_at: '2099-03-31T10:00:00Z',
  last_used_at: null,
};

const open = () => {
  renderWithProviders(
    <ToastProvider>
      <ApiKeySettings />
    </ToastProvider>,
  );
  clickNldd(uitklapRij('API-sleutels')!);
};

beforeEach(() => {
  api.apiGet.mockResolvedValue([KEY]);
  api.apiPost.mockResolvedValue({ ...KEY, api_key: 'bmp_geheim' });
  api.apiDelete.mockResolvedValue(undefined);
});
afterEach(() => vi.clearAllMocks());

describe('ApiKeySettings', () => {
  it('shows what a key is for and whether it is used, and revokes it after a question', async () => {
    open();
    await waitFor(() => getByNlddText('mailworks'));
    expect(document.querySelector('nldd-text-cell')?.getAttribute('supporting-text')).toBe(
      'Eindigt op ab12 · nog niet gebruikt · werkt tot 31 maart 2099',
    );
    clickNldd(getByNlddLabel('mailworks intrekken'));
    expect(api.apiDelete).not.toHaveBeenCalled();
    clickNldd(getByNlddText('Trek sleutel in'));
    await waitFor(() => expect(api.apiDelete).toHaveBeenCalledWith('/api/api-keys/k1'));
  });

  it('asks for a name, and shows the new key once', async () => {
    open();
    await waitFor(() => getByNlddText('API-sleutel toevoegen'));
    clickNldd(getByNlddText('API-sleutel toevoegen'));
    clickNldd(getByNlddText('Maak aan'));
    expect(api.apiPost).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Een naam moet ingevuld zijn.');

    const field = document.querySelector('nldd-text-field')!;
    act(() => {
      fireEvent(field, new CustomEvent('input', { detail: { value: ' mailworks ' }, bubbles: true }));
    });
    clickNldd(getByNlddText('Maak aan'));
    await waitFor(() => expect(document.querySelector('nldd-password-field')?.getAttribute('value')).toBe('bmp_geheim'));
    expect(api.apiPost).toHaveBeenCalledWith('/api/api-keys', { naam: 'mailworks' });
  });
});
