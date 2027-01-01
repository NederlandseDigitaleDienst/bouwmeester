import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getKoppelingen, type Koppeling } from '@/api/koppelingen';
import { renderWithProviders } from '@/test/utils';
import { Koppelingen } from './Koppelingen';

const open = vi.fn();
const isOpen = vi.fn(() => false);
vi.mock('@/hooks/useOpenDing', () => ({ useOpenDing: () => ({ open, isOpen }) }));
vi.mock('@/api/koppelingen', () => ({ getKoppelingen: vi.fn() }));
vi.mock('@/contexts/VocabularyContext', () => ({ useVocabulary: () => ({ nodeLabel: (t: string) => t }) }));

const lead = (n: number, over: Partial<Koppeling> = {}): Koppeling => ({
  soort: 'lead', id: `l${n}`, titel: `Lead ${n}`, rollen: [], afgesloten: false,
  initiatief_id: null, begrotingsjaar: null, node_type: null, ...over,
});
const rijen = () => [...document.querySelectorAll('nldd-list-item')];

describe('Koppelingen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isOpen.mockReturnValue(false);
  });

  it('opens what hangs on it, with as what', async () => {
    vi.mocked(getKoppelingen).mockResolvedValue([lead(1, { rollen: ['verantwoordelijke', 'aanbrenger'], afgesloten: true })]);
    renderWithProviders(<Koppelingen van="people" id="p1" naam="Noor" />);
    await waitFor(() => expect(rijen()).toHaveLength(1));
    expect(rijen()[0].querySelector('nldd-text-cell')?.getAttribute('supporting-text'))
      .toBe('Verantwoordelijke · Bracht hem binnen · Afgesloten');
    (rijen()[0] as HTMLElement).click();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ soort: 'lead', id: 'l1' }), 'Noor');
  });

  it('closes itself when what is clicked already stands under it', async () => {
    isOpen.mockReturnValue(true);
    vi.mocked(getKoppelingen).mockResolvedValue([lead(1)]);
    const onClose = vi.fn();
    renderWithProviders(<Koppelingen van="people" id="p1" naam="Noor" onClose={onClose} />);
    await waitFor(() => expect(rijen()).toHaveLength(1));
    (rijen()[0] as HTMLElement).click();
    expect(onClose).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('shows five first, and leaves out what the window already has', async () => {
    vi.mocked(getKoppelingen).mockResolvedValue([
      ...[1, 2, 3, 4, 5, 6].map((n) => lead(n)),
      lead(7, { soort: 'opdracht' }),
    ]);
    renderWithProviders(<Koppelingen van="nodes" id="n1" naam="Doel" zonder={['opdracht']} />);
    await waitFor(() => expect(rijen()).toHaveLength(5));
    (document.querySelector('nldd-button') as HTMLElement).click();
    await waitFor(() => expect(rijen()).toHaveLength(6));
    expect(screen.queryByText('Opdrachten')).toBeNull();
  });
});
