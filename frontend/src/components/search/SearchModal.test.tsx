import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { SearchModal } from './SearchModal';

const phone = vi.hoisted(() => ({ value: true }));
vi.mock('@/hooks/useMediaQuery', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useMediaQuery')>()),
  useIsPhone: () => phone.value,
}));

function Path() {
  return <output>{useLocation().pathname}</output>;
}

describe('SearchModal on a phone', () => {
  afterEach(() => {
    phone.value = true;
  });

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
    expect(container.querySelector('nldd-window')).toBeNull();
  });

  it('does nothing while it is closed', () => {
    const { container, onClose } = show(false);
    expect(container.querySelector('output')!.textContent).toBe('/tasks');
    expect(onClose).not.toHaveBeenCalled();
  });
});
