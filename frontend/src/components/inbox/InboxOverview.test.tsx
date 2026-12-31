import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InboxOverview } from './InboxOverview';

const stats = {
  corpus_node_count: 1433,
  open_task_count: 2,
  overdue_task_count: 1,
  active_opdracht_budget: 0,
};

function rows(props: Partial<React.ComponentProps<typeof InboxOverview>>) {
  const { container } = render(
    <MemoryRouter>
      <InboxOverview stats={stats} loading={false} personId="p1" unassignedCount={0} {...props} />
    </MemoryRouter>,
  );
  return [...container.querySelectorAll('nldd-list-item')].map((row) => ({
    href: row.getAttribute('href'),
    texts: [...row.querySelectorAll('nldd-text-cell')].map((c) => c.getAttribute('text')),
    busy: !!row.querySelector('nldd-activity-indicator'),
  }));
}

describe('InboxOverview', () => {
  it('toont elk cijfer als link naar wat het telt', () => {
    expect(rows({})).toEqual([
      { href: '/tasks?toon=open', texts: ['Open taken', '**2**'], busy: false },
      { href: '/tasks?toon=te-laat', texts: ['Achterstallig', '**1**'], busy: false },
    ]);
  });

  it('toont het budget alleen als er een is', () => {
    expect(rows({ stats: { ...stats, active_opdracht_budget: 2_000_000 } })[2]).toEqual({
      href: '/opdrachten?verantwoordelijke_id=p1',
      texts: ['Actief budget', expect.stringContaining('2')],
      busy: false,
    });
  });

  it('toont onverdeelde taken alleen als die er zijn', () => {
    expect(rows({ unassignedCount: 3 })[2]).toEqual({
      href: '/eenheid-overzicht',
      texts: ['Onverdeeld in jouw eenheid', '**3**'],
      busy: false,
    });
  });

  it('draait een indicator zolang er geladen wordt, en een streepje als het mislukt', () => {
    expect(rows({ stats: undefined, loading: true }).every((r) => r.busy)).toBe(true);
    expect(rows({ stats: undefined }).every((r) => !r.busy && r.texts[1] === '-')).toBe(true);
  });
});
