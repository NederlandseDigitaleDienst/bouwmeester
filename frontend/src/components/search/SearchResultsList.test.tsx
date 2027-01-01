import { act, screen } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/utils';
import type { SearchResult, SearchResultType } from '@/types';
import { SearchResultsList, useResultNavigation, useSearchTypes } from './SearchResults';

const openOpdrachtDetail = vi.fn();
vi.mock('@/contexts/OpdrachtDetailContext', () => ({ useOpdrachtDetail: () => ({ openOpdrachtDetail }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({}) }));
vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({}) }));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({}) }));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({}) }));
const rights = new Set<string>();
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => rights.has(p) }) }));

const hit = (result_type: SearchResultType, extra: Partial<SearchResult> = {}): SearchResult => ({
  id: result_type,
  result_type,
  title: `Een ${result_type}`,
  score: 0.5,
  url: '/ergens',
  ...extra,
});

describe('SearchResultsList', () => {
  it('says how many there are when not all of them are shown', () => {
    const results = [hit('opdracht', { subtitle: '2026' }), hit('casus')];
    renderWithProviders(
      <SearchResultsList
        query="water"
        data={{ results, total: 41, counts: { opdracht: 40, casus: 1 }, query: 'water' }}
        isLoading={false}
        isFetched
        onResultClick={vi.fn()}
      />,
    );
    const titles = [...document.querySelectorAll('nldd-title')].map((t) => t.getAttribute('text'));
    expect(titles).toEqual(['Opdracht (1 van 40)', 'Casus (1)']);
    expect(screen.getByText(/41 resultaten/)).toBeInTheDocument();
    expect(document.querySelector('nldd-text-cell')!.getAttribute('overline')).toBe('Begrotingsjaar 2026');
  });
});

describe('useSearchTypes', () => {
  it('always offers what follows membership, and the rest by permission', () => {
    rights.clear();
    rights.add('opdracht:read');
    let types: SearchResultType[] = [];
    function Types() {
      types = useSearchTypes();
      return null;
    }
    renderWithProviders(<Types />);
    expect(types).toEqual(['initiatief', 'casus', 'issue', 'initiatief_update', 'opdracht']);
  });
});

describe('useResultNavigation', () => {
  it('opens an opdracht over the page and goes to the address of a casus', () => {
    let open: (r: SearchResult) => void = () => {};
    function Probe() {
      open = useResultNavigation();
      return <output>{useLocation().pathname}</output>;
    }
    renderWithProviders(<Probe />);
    act(() => open(hit('opdracht')));
    expect(openOpdrachtDetail).toHaveBeenCalledWith('opdracht');
    act(() => open(hit('casus', { url: '/initiatieven/i1/casussen' })));
    expect(screen.getByRole('status').textContent).toBe('/initiatieven/i1/casussen');
  });
});
