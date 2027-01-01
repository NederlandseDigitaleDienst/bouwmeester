import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { DashboardStats } from '@/types';
import { InboxBudget, InboxDecisions } from './InboxOverview';

const state = vi.hoisted(() => ({ parts: [] as object[] }));
vi.mock('@/components/admin/useAdminParts', () => ({ useAdminParts: () => ({ parts: state.parts, counting: false }) }));

const part = (id: string, group: string, count: number) => ({ id, label: id, icon: 'users', group, count, failed: false });
const rows = (element: React.ReactElement) =>
  [...render(<MemoryRouter>{element}</MemoryRouter>).container.querySelectorAll('nldd-list-item')].map((row) => [
    row.getAttribute('href'),
    ...[...row.querySelectorAll('nldd-text-cell')].map((c) => c.getAttribute('text')),
  ]);

describe('InboxDecisions', () => {
  beforeEach(() => {
    state.parts = [];
  });

  it('is er niet als er niets wacht', () => {
    state.parts = [part('placements', 'beoordelen', 0)];
    expect(render(<MemoryRouter><InboxDecisions withoutUnit={0} withoutPerson={0} /></MemoryRouter>).container.innerHTML).toBe('');
  });

  it('toont wat wacht als link, en geen tellers uit de rest van Beheer', () => {
    state.parts = [part('placements', 'beoordelen', 2), part('requests', 'beoordelen', 0), part('sync-status', 'organisatie', 1)];
    expect(rows(<InboxDecisions withoutUnit={3} withoutPerson={1} />)).toEqual([
      ['/tasks?toon=eenheid', 'Taken in jouw eenheid zonder verantwoordelijke', '**1**'],
      ['/tasks?toon=eenheid', 'Taken zonder eenheid', '**3**'],
      ['/admin?tab=placements', 'placements', '**2**'],
    ]);
  });
});

describe('InboxBudget', () => {
  const stats = (budget: unknown) => ({ active_opdracht_budget: budget, begrotingsjaar: 2027 }) as DashboardStats;

  it('leest het bedrag, dat als tekst komt, en laat nul weg', () => {
    expect(rows(<InboxBudget stats={stats('0.00')} personId="p1" />)).toEqual([]);
    expect(rows(<InboxBudget stats={stats('2000000.00')} personId="p1" />)).toEqual([
      ['/opdrachten?verantwoordelijke_id=p1', 'Jouw actieve budget 2027', expect.stringContaining('2')],
    ]);
  });
});
