import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { DashboardStats } from '@/types';
import { InboxBudget } from './InboxOverview';

const rows = (element: React.ReactElement) =>
  [...render(<MemoryRouter>{element}</MemoryRouter>).container.querySelectorAll('nldd-list-item')].map((row) => [
    row.getAttribute('href'),
    ...[...row.querySelectorAll('nldd-text-cell')].map((c) => c.getAttribute('text')),
  ]);

describe('InboxBudget', () => {
  const stats = (budget: unknown) => ({ active_opdracht_budget: budget, begrotingsjaar: 2027 }) as DashboardStats;

  it('leest het bedrag, dat als tekst komt, en laat nul weg', () => {
    expect(rows(<InboxBudget stats={stats('0.00')} personId="p1" />)).toEqual([]);
    expect(rows(<InboxBudget stats={stats('2000000.00')} personId="p1" />)).toEqual([
      ['/opdrachten?verantwoordelijke_id=p1', 'Jouw actieve budget 2027', expect.stringContaining('2')],
    ]);
  });
});
