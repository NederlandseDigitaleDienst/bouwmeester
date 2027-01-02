import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import { PersonDetailModal } from './PersonDetailModal';
import { PersonRow } from './PersonRow';

const api = vi.hoisted(() => ({ rights: {} as Record<string, boolean>, open: vi.fn(), teams: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ authenticated: false }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPerson: null }) }));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: api.open }) }));
vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({ openNodeDetail: vi.fn() }) }));
vi.mock('@/contexts/SamenwerkingsverbandDetailContext', () => ({ useSamenwerkingsverbandDetail: () => ({ openSamenwerkingsverband: vi.fn() }) }));
vi.mock('@/contexts/VocabularyContext', () => ({ useVocabulary: () => ({ nodeLabel: (t: string) => t }) }));
vi.mock('@/api/samenwerkingsverbanden', async (orig) => ({
  ...(await orig<object>()),
  getSamenwerkingsverbandenForPerson: async () => [],
}));
vi.mock('@/api/people', async (orig) => ({
  ...(await orig<object>()),
  getPerson: async () => ({
    id: 'p1', naam: 'Persoon A', functie: 'adviseur', is_agent: false, is_active: true,
    emails: [{ id: 'm1', email: 'a@example.nl', is_default: true }], phones: [],
    can_edit: api.rights.edit, can_place: api.rights.place,
  }),
  getPersonSummary: async () => ({ open_task_count: 0, done_task_count: 0, open_tasks: [], stakeholder_nodes: [] }),
  getPersonOrganisaties: api.teams,
}));

const odi = { id: 'odi', naam: 'Organisatie D', kort: 'ODI', kleur: 'odi' };
const has = (selector: string) => document.querySelector(selector) !== null;
const open = async (rights: Record<string, boolean>) => {
  api.rights = rights;
  api.teams.mockResolvedValue([{
    id: 'pl1', person_id: 'p1', organisatie_eenheid_id: 'e1', organisatie_eenheid_naam: 'Team X', dienstverband: 'in_dienst',
    start_datum: '2026-01-01', eind_datum: null, can_change: rights.change, can_end: rights.end,
  }]);
  renderWithProviders(<ToastProvider><PersonDetailModal personId="p1" open onClose={vi.fn()} /></ToastProvider>);
  await waitFor(() => expect(has('[text="Team X"]')).toBe(true));
};

describe('the card of a person', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers no action to someone who may only look', async () => {
    await open({ edit: false, place: false, change: false, end: false });
    expect(has('[text="a@example.nl"]')).toBe(true);
    expect(has('[accessible-label="Bewerken"]')).toBe(false);
    expect(has('[text="Plaatsing toevoegen"]')).toBe(false);
    expect(has('[accessible-label="Acties voor Team X"]')).toBe(false);
  });

  it('offers each action on its own right', async () => {
    await open({ edit: true, place: true, change: false, end: true });
    expect(has('[accessible-label="Bewerken"]')).toBe(true);
    expect(has('[text="Plaatsing toevoegen"]')).toBe(true);
    expect(has('[accessible-label="Acties voor Team X"]')).toBe(true);
    expect(has('[text="Beëindigen"]')).toBe(true);
    expect(has('[text="Bewerken"]')).toBe(false);
  });

  it('never says "no place" when the places did not load', async () => {
    api.rights = { place: true };
    api.teams.mockRejectedValue(new Error('weg'));
    renderWithProviders(<ToastProvider><PersonDetailModal personId="p1" open onClose={vi.fn()} /></ToastProvider>);
    await waitFor(() => expect(has('[text^="De plaatsingen konden niet"]')).toBe(true));
    expect(document.body.textContent).not.toContain('Nog in geen team');
  });
});

describe('in dienst bij', () => {
  const plek = (id: string, eenheid: string, extra: object) => ({
    id, person_id: 'p1', organisatie_eenheid_id: id, organisatie_eenheid_naam: eenheid, start_datum: '2026-01-01', eind_datum: null, ...extra,
  });
  const toon = async (plekken: object[]) => {
    api.rights = {};
    api.teams.mockResolvedValue(plekken);
    renderWithProviders(<ToastProvider><PersonDetailModal personId="p1" open onClose={vi.fn()} /></ToastProvider>);
    await waitFor(() => expect(has('[text="Team X"]')).toBe(true));
  };

  it('names the organisation a team is part of', async () => {
    await toon([plek('a', 'Team X', {}), plek('b', 'Team Y', { onderdeel_van: 'ORG' })]);
    expect(has('[text="Team Y · ORG"]')).toBe(true);
  });

  it('says who employs someone apart from where they work', async () => {
    await toon([plek('a', 'Team X', { dienstverband: 'op_opdracht', in_dienst_bij: odi })]);
    expect(has('[text="Organisatie D"]')).toBe(true);
    expect(has('nldd-tag[text="ODI"]')).toBe(true);
    expect(has('[supporting-text^="Op opdracht · Sinds"]')).toBe(true);
  });

  it('leaves out an unknown employer for who cannot fill it in', async () => {
    await toon([plek('a', 'Team X', { dienstverband: 'extern', in_dienst_bij: null })]);
    expect(has('[text^="Nog niet ingevuld"]')).toBe(false);
  });

  it('shows an employer without a color of its own in gray, and a title with a capital', async () => {
    const gemeente = { id: 'g', naam: 'Gemeente Voorbeeld', kort: 'Gemeente Voorbeeld', kleur: null };
    await toon([plek('a', 'Team X', { functietitel: 'hoofd', in_dienst_bij: gemeente })]);
    expect(has('nldd-tag[text="Gemeente Voorbeeld"][color="neutral"]')).toBe(true);
    expect(has('nldd-text-cell[supporting-text^="Hoofd"]')).toBe(true);
  });

  it('asks who can change it for an unknown employer', async () => {
    await toon([plek('a', 'Team X', { dienstverband: 'extern', in_dienst_bij: null, can_change: true })]);
    expect(has('[text="Nog niet ingevuld"]')).toBe(true);
  });
});

describe('a person in a list', () => {
  it('opens the card, and says when someone is not simply employed here', () => {
    renderWithProviders(
      <PersonRow person={{ id: 'p1', naam: 'Persoon A', functie: 'adviseur', dienstverband: 'op_opdracht', in_dienst_bij: odi }} />,
    );
    expect(document.querySelector('nldd-text-cell[text="Persoon A"]')!.getAttribute('supporting-text')).toBe(
      'Adviseur · Op opdracht',
    );
    expect(has('nldd-tag[text="ODI"][color="bruin"][accessible-label="In dienst bij Organisatie D"]')).toBe(true);
    fireEvent.click(document.querySelector('nldd-list-item-segment')!);
    expect(api.open).toHaveBeenCalledWith('p1');
  });
});
