import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/contexts/ToastContext';
import { clickNldd, getByNlddLabel, renderWithProviders } from '@/test/utils';
import { SamenwerkingsverbandDetailModal } from './SamenwerkingsverbandDetailModal';

const api = vi.hoisted(() => ({ rights: [] as string[], get: vi.fn() }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => api.rights.includes(p) }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ authenticated: false }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPersonId: null }) }));
vi.mock('@/hooks/usePeople', async (orig) => ({ ...(await orig<object>()), usePeople: () => ({ data: [] }) }));
vi.mock('@/components/mattermost/MattermostLidmaatschapSection', () => ({ MattermostLidmaatschapSection: () => null }));
vi.mock('@/api/samenwerkingsverbanden', async (orig) => ({ ...(await orig<object>()), getSamenwerkingsverband: api.get }));

const has = (selector: string) => document.querySelector(selector) !== null;
const open = async (...rights: string[]) => {
  api.rights = rights.map((r) => `samenwerkingsverband:${r}`);
  renderWithProviders(<ToastProvider><SamenwerkingsverbandDetailModal id="s1" onClose={vi.fn()} /></ToastProvider>);
  await waitFor(() => expect(has('[text="Persoon A"]')).toBe(true));
};

describe('the window of a samenwerkingsverband', () => {
  beforeEach(() => {
    api.get.mockResolvedValue({
      id: 's1', naam: 'Werkgroep X', type: 'werkgroep', created_at: '2026-01-01T00:00:00Z', aantal_leden: 1,
      leden: [{ id: 'l1', samenwerkingsverband_id: 's1', person_id: 'p1', person_naam: 'Persoon A', start_datum: '2026-01-01', created_at: '' }],
    });
  });

  it('offers no change to someone who may only look', async () => {
    await open();
    expect(has('[accessible-label="Kopieer link"]')).toBe(true);
    expect(has('nldd-menu-item[text="Titel wijzigen"]')).toBe(false);
    expect(has('[text="Toevoegen"]')).toBe(false);
    expect(has('[text="Verwijderen"]')).toBe(false);
    expect(has('[accessible-label$=" wijzigen"]')).toBe(false);
  });

  it('offers changing and deleting each on its own right', async () => {
    await open('update');
    expect(has('nldd-menu-item[text="Titel wijzigen"]')).toBe(true);
    // Inside the window: a menu at the document root is inert under an open sheet.
    expect(has('nldd-sheet [accessible-label="Acties voor Persoon A"] nldd-menu-item[text="Bewerken"]')).toBe(true);
    expect(has('[slot="footer"] [text="Verwijderen"]')).toBe(false);
  });

  it('asks for a person before it adds a member', async () => {
    await open('update');
    fireEvent(document.querySelector('nldd-menu-item[text="Lid"]')!, new CustomEvent('select'));
    clickNldd(getByNlddLabel('Voeg toe'));
    expect(document.body.innerHTML).toContain('Er moet een persoon gekozen zijn.');
  });
});
