import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ParlementairItem } from '@/types';
import { renderWithProviders } from '@/test/utils';
import { ParlementairVenster } from './ParlementairVenster';

const pickUp = vi.hoisted(() => vi.fn());
const getEdges = vi.hoisted(() => vi.fn());
const me = { id: 'p1', naam: 'Noor Jansen' };

vi.mock('@/api/parlementair', async (original) => ({ ...(await original<object>()), pickUpParlementairItem: pickUp }));
vi.mock('@/api/edges', async (original) => ({ ...(await original<object>()), getEdges }));
vi.mock('@/api/client', () => ({ apiGet: vi.fn(async () => []), apiPut: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPerson: me }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({ openNodeDetail: vi.fn() }) }));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }));
vi.mock('@/contexts/VocabularyContext', () => ({ useVocabulary: () => ({ nodeLabel: (v: string) => v, edgeLabel: (v: string) => v }) }));

const item = (extra: Partial<ParlementairItem> = {}): ParlementairItem => ({
  id: 'i1', type: 'motie', zaak_id: 'z', zaak_nummer: '36', titel: 'Motie', onderwerp: 'Open standaarden',
  bron: 'tweede_kamer', status: 'imported', stand: 'nieuw', created_at: '2027-01-01T00:00:00Z', ...extra,
});
const show = (it: ParlementairItem) =>
  renderWithProviders(<ParlementairVenster item={it} open onClose={vi.fn()} onKlaar={vi.fn()} />);
const badge = (text: string) => document.querySelector(`nldd-tag[text="${text}"]`);
const button = (text: string) => document.querySelector(`nldd-button[text="${text}"]`);

beforeEach(() => {
  pickUp.mockReset().mockResolvedValue(item());
  getEdges.mockReset().mockResolvedValue([]);
});

it('asks first who picks it up, and judges only after that', async () => {
  show(item());
  expect(badge('Nieuw')).toBeTruthy();
  expect(button('Beoordeling afronden')).toBeNull();
  expect(screen.queryByText('Vervolgacties')).toBeNull();
  fireEvent(button('Pak op')!, new CustomEvent('click'));
  await waitFor(() => expect(pickUp).toHaveBeenCalledWith('i1', 'p1'));
});

it('can still be picked up after it left the new ones', () => {
  show(item({ stand: 'niet_opgepakt' }));
  expect(badge('Niet opgepakt')).toBeTruthy();
  expect(button('Pak op')).toBeTruthy();
});

it('is judged by whoever has it', () => {
  show(item({ stand: 'opgepakt', opgepakt_door: me }));
  expect(button('Pak op')).toBeNull();
  expect(button('Beoordeling afronden')).toBeTruthy();
});

it('asks for the connection before the full text', () => {
  show(item({ corpus_node_id: 'n1', llm_samenvatting: 'Kort.', document_tekst: 'Lang.' }));
  const titles = [...document.querySelectorAll('nldd-title')].map((el) => el.getAttribute('text'));
  const at = titles.indexOf('Samenvatting');
  expect(titles.slice(at, at + 3)).toEqual(['Samenvatting', 'Verbindingen', 'Tekst']);
});

it('leads to Beleid only once it is connected to a topic', async () => {
  show(item({ corpus_node_id: 'n1' }));
  await waitFor(() => expect(getEdges).toHaveBeenCalled());
  expect(button('Bekijk bij Beleid')).toBeNull();
});

it('leads to Beleid when it is connected', async () => {
  getEdges.mockResolvedValue([{
    id: 'e1', from_node_id: 'n1', to_node_id: 'n2', edge_type_id: 'draagt_bij_aan', created_at: '2027-01-01T00:00:00Z',
    to_node: { id: 'n2', title: 'Digitale overheid', node_type: 'dossier' },
  }]);
  show(item({ corpus_node_id: 'n1' }));
  await waitFor(() => expect(button('Bekijk bij Beleid')).toBeTruthy());
  expect(button('Digitale overheid')).toBeTruthy();
});
