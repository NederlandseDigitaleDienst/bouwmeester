import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { clickNldd, renderWithProviders } from '@/test/utils';
import type { LeadUpdatePost } from '@/types';
import { LeadActivityType, type LeadActivity } from '@/types';
import { ToastProvider } from '@/contexts/ToastContext';
import { LaatsteGebeurtenis, LeadTijdlijn } from './LeadTijdlijn';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ person: { id: 'p1', is_admin: false } }) }));

const listLeadUpdates = vi.fn();
const editLeadUpdate = vi.fn();
vi.mock('@/api/leadUpdates', async (orig) => ({
  ...(await orig<typeof import('@/api/leadUpdates')>()),
  listLeadUpdates: (...args: unknown[]) => listLeadUpdates(...args),
  editLeadUpdate: (...args: unknown[]) => editLeadUpdate(...args),
}));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

const post = (id: string, extra: Partial<LeadUpdatePost>): LeadUpdatePost => ({
  id,
  lead_id: 'l1',
  titel: id,
  body_internal: null,
  body_public: null,
  mail_subject: null,
  mail_to: null,
  mail_cc: null,
  published_at: null,
  published_by_id: null,
  published_by_naam: null,
  created_at: '2026-11-20T00:00:00Z',
  updated_at: null,
  ...extra,
});

const POSTS = [
  post('Publiek', { body_public: 'Wat buiten mag', published_at: '2026-11-21T00:00:00Z' }),
  post('Concept met tekst', { body_public: 'Later' }),
  post('Concept zonder tekst', {}),
];

const rij = (titel: string) => [...document.querySelectorAll('nldd-text[weight="medium"] p')].find((p) => p.textContent === titel)!
  .closest('nldd-container[gap="12"]')!;
const segment = (titel: string, label: string) => rij(titel).querySelector(`nldd-menu-item[text="${label}"]`)!;
const knop = (tekst: string) => [...document.querySelectorAll('nldd-button')].find((b) => b.getAttribute('text') === tekst)!;

const activiteit = (n: number): LeadActivity => ({
  id: `a${n}`,
  lead_id: 'l1',
  content: `Notitie ${n}`,
  activity_type: LeadActivityType.NOTE,
  author_id: 'p1',
  author_naam: 'Sam Voorbeeld',
  metadata_: {},
  uitkomst: null,
  vervolgacties: null,
  created_at: `2026-11-${String(n).padStart(2, '0')}T00:00:00Z`,
});

async function render(publiekVast: boolean, activities: LeadActivity[] = []) {
  const uit = renderWithProviders(
    <ToastProvider><LeadTijdlijn lead={{ id: 'l1', activities }} publiekVast={publiekVast} nieuweUpdate={false} onNieuweUpdateKlaar={() => {}} /></ToastProvider>,
  );
  await waitFor(() => expect(document.body.textContent).toContain('Publiek'));
  return uit;
}

async function bewerk(titel: string) {
  await act(async () => void segment(titel, 'Bewerken').dispatchEvent(new CustomEvent('select')));
  await waitFor(() => expect(knop('Bewaar als concept')).toBeTruthy());
}

function titelveld() {
  const veld = [...document.querySelectorAll('nldd-form-field')].find(
    (f) => ((f as HTMLElement & { label?: string }).label ?? f.getAttribute('label')) === 'Titel',
  );
  return veld!.querySelector('nldd-text-field')!;
}

describe('De updates in de tijdlijn bij een lead met casus', () => {
  beforeEach(() => {
    listLeadUpdates.mockReset().mockResolvedValue(POSTS);
    editLeadUpdate.mockReset().mockResolvedValue(POSTS[0]);
  });

  it('publiceert geen update met publieke tekst meer', async () => {
    await render(true);
    expect(segment('Concept met tekst', 'Publiceren').hasAttribute('disabled')).toBe(true);
    expect(segment('Concept zonder tekst', 'Publiceren').hasAttribute('disabled')).toBe(false);
    // Van de pagina halen kan wel.
    expect(segment('Publiek', 'Van de publieke pagina halen').hasAttribute('disabled')).toBe(false);
  });

  it('laat titel en publieke tekst van een gepubliceerde update staan', async () => {
    await render(true);
    await bewerk('Publiek');
    expect(titelveld().hasAttribute('readonly')).toBe(true);
    expect(knop('Bewaar en publiceer').hasAttribute('disabled')).toBe(true);
    await act(async () => {
      clickNldd(knop('Bewaar als concept'));
    });
    const data = editLeadUpdate.mock.calls[0][2];
    expect(data).not.toHaveProperty('titel');
    expect(data).not.toHaveProperty('body_public');
  });

  it('zonder casus blijft alles open', async () => {
    await render(false);
    expect(segment('Concept met tekst', 'Publiceren').hasAttribute('disabled')).toBe(false);
    await bewerk('Publiek');
    expect(titelveld().hasAttribute('readonly')).toBe(false);
    await act(async () => {
      clickNldd(knop('Bewaar als concept'));
    });
    expect(editLeadUpdate.mock.calls[0][2]).toMatchObject({ titel: 'Publiek', body_public: 'Wat buiten mag' });
  });

  it('slaat bij dubbelklikken één keer op', async () => {
    await render(false);
    await bewerk('Publiek');
    await act(async () => {
      const opslaan = knop('Bewaar als concept');
      clickNldd(opslaan);
      clickNldd(opslaan);
    });
    expect(editLeadUpdate).toHaveBeenCalledOnce();
  });
});

describe('LeadTijdlijn', () => {
  beforeEach(() => {
    listLeadUpdates.mockReset().mockResolvedValue(POSTS);
  });

  it('zet concepten vooraan, de rest op datum, en toont eerst vijf regels', async () => {
    await render(false, [activiteit(22), activiteit(20), activiteit(19), activiteit(18)]);
    const volgorde = () =>
      ['Concept met tekst', 'Concept zonder tekst', 'Notitie 22', 'Publiek', 'Notitie 20', 'Notitie 19', 'Notitie 18'].map((t) =>
        document.body.textContent!.indexOf(t),
      );
    const eerst = volgorde();
    expect(eerst.slice(0, 5)).toEqual([...eerst.slice(0, 5)].sort((a, b) => a - b));
    expect(eerst[0]).toBeGreaterThan(-1);
    expect(eerst.slice(5)).toEqual([-1, -1]);
    await act(async () => clickNldd(knop('Toon alle 7')));
    expect(volgorde().every((i) => i > -1)).toBe(true);
  });
});

describe('LaatsteGebeurtenis', () => {
  const toon = (activities: LeadActivity[], naar = () => {}) =>
    renderWithProviders(<ToastProvider><LaatsteGebeurtenis lead={{ id: 'l1', activities }} onNaarTijdlijn={naar} /></ToastProvider>);
  const knoptekst = () => document.querySelector('nldd-button')?.getAttribute('text');

  it('noemt het nieuwste wat gebeurd is, en een concept niet', async () => {
    listLeadUpdates.mockReset().mockResolvedValue([POSTS[0], post('Concept', { created_at: '2026-12-20T00:00:00Z' })]);
    toon([activiteit(20)]);
    await waitFor(() => expect(knoptekst()).toMatch(/^Update, /));
    expect(document.body.textContent).toContain(': Publiek');
  });

  it('toont de tekst zonder opmaak en gaat naar de tijdlijn', async () => {
    listLeadUpdates.mockReset().mockResolvedValue([]);
    const naar = vi.fn();
    toon([{ ...activiteit(20), content: '**Gebeld**\n\nmet de gemeente' }], naar);
    expect(document.body.textContent).toContain(': Gebeld met de gemeente');
    clickNldd(document.querySelector('nldd-button')!);
    expect(naar).toHaveBeenCalledOnce();
  });

  it('is er niet als er nog niets gebeurd is', () => {
    listLeadUpdates.mockReset().mockResolvedValue([]);
    toon([]);
    expect(document.querySelector('nldd-button')).toBeNull();
  });
});
