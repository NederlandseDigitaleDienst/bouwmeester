import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { act } from '@testing-library/react';

import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import type { Casus } from '@/types';
import { AfwijzenModal, KoelkastModal } from './KoelkastModal';

const zetInKoelkast = vi.fn();
const wijsCasusAf = vi.fn();
vi.mock('@/api/casussen', async (orig) => ({
  ...(await orig<typeof import('@/api/casussen')>()),
  zetInKoelkast: (...args: unknown[]) => zetInKoelkast(...args),
  wijsCasusAf: (...args: unknown[]) => wijsCasusAf(...args),
}));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

const CASUS = { id: 'c1', lead_id: 'l1', title: 'Casus', fase: 'uitvoeren', startvoorwaarden: {}, team_count: 0, issue_count: 0, issue_done_count: 0, created_at: '2026-11-01T00:00:00Z' } as unknown as Casus;

const knop = (tekst: string) => [...document.querySelectorAll('nldd-button')].find((b) => b.getAttribute('text') === tekst)!;
const klik = (tekst: string) => act(async () => { knop(tekst).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const typ = (sel: string, value: string) =>
  act(async () => { document.querySelector(sel)!.dispatchEvent(new CustomEvent('input', { detail: { value } })); });

const kiesDoor = (value: string) =>
  act(async () => { document.querySelector('nldd-dropdown')!.dispatchEvent(new CustomEvent('change', { detail: { value } })); });

function render(onClose = vi.fn()) {
  renderWithProviders(
    <ToastProvider>
      <KoelkastModal casus={CASUS} onClose={onClose} />
    </ToastProvider>,
  );
  return onClose;
}

describe('KoelkastModal', () => {
  beforeEach(() => zetInKoelkast.mockReset().mockResolvedValue({ ...CASUS }));

  it('slaat niets op zonder reden en datum', async () => {
    const onClose = render();
    await klik('In de koelkast zetten');
    expect(zetInKoelkast).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Zeg waarom de casus in de koelkast gaat.');
    // Ook wiens keuze het is, moet erbij.
    await typ('nldd-multi-line-text-field', 'Geen tijd');
    await typ('nldd-date-field, nldd-text-field', '2099-01-15');
    await klik('In de koelkast zetten');
    expect(zetInKoelkast).not.toHaveBeenCalled();
  });

  it('zet de casus in de koelkast met reden en datum', async () => {
    const onClose = render();
    await kiesDoor('organisatie');
    await typ('nldd-multi-line-text-field', ' Partner heeft geen tijd ');
    await typ('nldd-date-field, nldd-text-field', '2099-01-15');
    await klik('In de koelkast zetten');
    expect(zetInKoelkast).toHaveBeenCalledWith('c1', { reden: 'Partner heeft geen tijd', door: 'organisatie', verwacht_terug: '2099-01-15' });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('AfwijzenModal', () => {
  it('wijst af met reden en wiens keuze, zonder datum', async () => {
    wijsCasusAf.mockReset().mockResolvedValue({ ...CASUS });
    const onClose = vi.fn();
    renderWithProviders(
      <ToastProvider>
        <AfwijzenModal casus={CASUS} onClose={onClose} />
      </ToastProvider>,
    );
    expect(document.querySelector('nldd-date-field')).toBeNull();
    await kiesDoor('ons');
    await typ('nldd-multi-line-text-field', 'Past niet');
    await klik('Afwijzen');
    expect(wijsCasusAf).toHaveBeenCalledWith('c1', { reden: 'Past niet', door: 'ons' });
    expect(onClose).toHaveBeenCalled();
  });
});
