import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

import { useSearchWindow } from '@/hooks/useSearchWindow';
import { SearchRedirect } from '@/pages/SearchRedirect';
import { SearchWindow } from './SearchWindow';

const useSearch = vi.hoisted(() => vi.fn((_query: string, _types?: string[]) => ({})));
vi.mock('@/hooks/useSearch', () => ({ useSearch }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }));
vi.mock('./SearchResults', async (orig) => ({
  ...(await orig<typeof import('./SearchResults')>()),
  useResultNavigation: () => vi.fn(),
}));

interface Seen {
  search: ReturnType<typeof useSearchWindow>;
  go: ReturnType<typeof useNavigate>;
  path: string;
}
const seen = {} as Seen;
function Probe({ tell }: { tell: (now: Seen) => void }) {
  tell({ search: useSearchWindow(), go: useNavigate(), path: useLocation().pathname });
  return null;
}

// The history of the browser itself: that is what the back button uses.
function show(at: string) {
  window.history.replaceState(null, '', at);
  return render(
    <BrowserRouter>
      <Probe tell={(now) => void Object.assign(seen, now)} />
      <SearchWindow />
      <Routes>
        <Route path="/search" element={<SearchRedirect />} />
        <Route path="*" element={null} />
      </Routes>
    </BrowserRouter>,
  ).container;
}

const field = (c: HTMLElement) => c.querySelector<HTMLElement & { value?: string }>('nldd-search')!;
const input = (el: Element, value: string) =>
  act(() => void el.dispatchEvent(new CustomEvent('input', { detail: { value }, bubbles: true })));

beforeEach(() => useSearch.mockClear());
afterEach(() => window.history.replaceState(null, '', '/'));

describe('SearchWindow', () => {
  it('opens over the page, and the back button closes it', async () => {
    show('/tasks');
    expect(seen.search.isOpen).toBe(false);
    act(() => seen.search.open());
    expect(seen.search.isOpen).toBe(true);
    expect(seen.path).toBe('/tasks');
    act(() => seen.go(-1));
    await waitFor(() => expect(seen.search.isOpen).toBe(false));
    expect(seen.path).toBe('/tasks');
  });

  it('is there again with the same term after going back from a result', async () => {
    const c = show('/tasks');
    act(() => seen.search.open());
    input(field(c), 'digi');
    act(() => seen.go('/initiatieven/i1'));
    expect(seen.search.isOpen).toBe(false);
    // The element closes itself after a choice; that must not go back a step.
    act(() => seen.search.close());
    expect(seen.path).toBe('/initiatieven/i1');
    act(() => seen.go(-1));
    await waitFor(() => expect(seen.search.isOpen).toBe(true));
    expect(field(c).value).toBe('digi');
  });

  it('opens with the term of an old link, and closes without leaving', () => {
    show('/search?q=water');
    expect(seen.path).toBe('/');
    expect(seen.search.isOpen).toBe(true);
    expect(useSearch).toHaveBeenLastCalledWith('water', undefined);
    act(() => seen.search.close());
    expect(seen.search.isOpen).toBe(false);
    expect(seen.path).toBe('/');
  });

  it('keeps what was typed after an old link when going back from a result', async () => {
    const c = show('/search?q=water');
    input(field(c), 'dijken');
    act(() => seen.go('/initiatieven/i1'));
    act(() => seen.go(-1));
    await waitFor(() => expect(seen.search.isOpen).toBe(true));
    expect(field(c).value).toBe('dijken');
  });

  it('keeps the term when the filter sends its own input', () => {
    const c = show('/tasks');
    act(() => seen.search.open());
    input(field(c), 'digi');
    input(c.querySelector('nldd-dropdown')!, 'task');
    expect(field(c).value).toBe('digi');
  });
});
