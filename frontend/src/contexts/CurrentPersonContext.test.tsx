import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CurrentPersonProvider, useCurrentPerson } from './CurrentPersonContext';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ oidcConfigured: true, person: { id: 'p1' }, viewAsNonAdmin: false }),
}));
// The people list is still on its way.
vi.mock('@/hooks/usePeople', () => ({ usePeople: () => ({ data: undefined, error: null }) }));

function Probe() {
  const { currentPerson, currentPersonId } = useCurrentPerson();
  return <output>{`${currentPersonId} ${currentPerson}`}</output>;
}

describe('CurrentPersonProvider', () => {
  it('kent het id van wie is ingelogd zonder op de personenlijst te wachten', () => {
    render(
      <CurrentPersonProvider>
        <Probe />
      </CurrentPersonProvider>,
    );
    expect(screen.getByRole('status').textContent).toBe('p1 null');
  });
});
