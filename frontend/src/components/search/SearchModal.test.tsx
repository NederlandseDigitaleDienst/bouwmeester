import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { SearchModal } from './SearchModal';

const phone = vi.hoisted(() => ({ value: true }));
vi.mock('@/hooks/useMediaQuery', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useMediaQuery')>()),
  useIsPhone: () => phone.value,
}));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }));
vi.mock('@/hooks/useSearch', () => ({ useSearch: () => ({}) }));
vi.mock('./SearchResults', async (orig) => ({
  ...(await orig<typeof import('./SearchResults')>()),
  useResultNavigation: () => vi.fn(),
}));

function Path() {
  return <output>{useLocation().pathname}</output>;
}

afterEach(() => {
  phone.value = true;
});

describe('SearchModal on a phone', () => {
  const show = (open: boolean, onClose = vi.fn()) => {
    const { container } = render(
      <MemoryRouter initialEntries={['/tasks']}>
        <SearchModal open={open} onClose={onClose} />
        <Path />
      </MemoryRouter>,
    );
    return { container, onClose };
  };

  it('goes to the search page instead of opening a window', () => {
    const { container, onClose } = show(true);
    expect(container.querySelector('output')!.textContent).toBe('/search');
    expect(onClose).toHaveBeenCalledOnce();
    expect(container.querySelector('nldd-search')).toBeNull();
  });

  it('does nothing while it is closed', () => {
    const { container, onClose } = show(false);
    expect(container.querySelector('output')!.textContent).toBe('/tasks');
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('SearchModal on a wider screen', () => {
  it('keeps the query when a filter button sends its own input', () => {
    phone.value = false;
    const { container } = render(
      <MemoryRouter>
        <SearchModal open onClose={vi.fn()} />
      </MemoryRouter>,
    );
    const search = container.querySelector<HTMLElement & { value?: string }>('nldd-search')!;
    const filter = container.querySelector('nldd-toggle-button')!;
    const input = (el: Element, value: string) =>
      act(() => void el.dispatchEvent(new CustomEvent('input', { detail: { value }, bubbles: true })));

    input(search, 'digi');
    input(filter, 'task');
    expect(search.value).toBe('digi');
  });
});
