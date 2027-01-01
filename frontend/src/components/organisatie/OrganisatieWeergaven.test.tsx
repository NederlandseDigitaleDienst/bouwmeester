import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { OrganisatieWeergaven } from './OrganisatieWeergaven';

const state = vi.hoisted(() => ({ rechten: [] as string[], kringen: [] as object[], laden: false }));
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => state.rechten.includes(p), isLoading: state.laden }),
}));
vi.mock('@/hooks/useSmoelenboek', () => ({ useMijnKringen: () => ({ data: state.kringen, isLoading: false }) }));

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

function open(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<OrganisatieWeergaven />}>
          <Route path="*" element={<Where />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}
const keuzes = (c: HTMLElement) => [...c.querySelectorAll('nldd-segmented-control-item')].map((i) => i.getAttribute('text'));
const waar = () => screen.getByTestId('where').textContent;

describe('OrganisatieWeergaven', () => {
  beforeEach(() => {
    Object.assign(state, { rechten: ['org:read', 'orgplaat:read'], kringen: [{}], laden: false });
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('offers only what someone may see', () => {
    expect(keuzes(open('/organisatie').container)).toEqual(['Eenheden', 'Smoelenboek', 'Orgplaat']);
    state.rechten = ['org:read'];
    expect(keuzes(open('/organisatie').container)).toEqual(['Eenheden', 'Smoelenboek']);
    state.kringen = [];
    expect(keuzes(open('/organisatie').container)).toEqual([]);
  });

  it('offers the partnerships as a view, also to who may see nothing else', () => {
    state.rechten.push('samenwerkingsverband:read');
    expect(keuzes(open('/samenwerkingsverbanden').container)).toEqual(['Eenheden', 'Samenwerking', 'Smoelenboek', 'Orgplaat']);
    Object.assign(state, { rechten: ['samenwerkingsverband:read'], kringen: [] });
    const { container } = open('/organisatie');
    expect(container.querySelector('output')?.textContent).toBe('/samenwerkingsverbanden');
  });

  it('offers everyone as a list beside the units', () => {
    state.rechten.push('people:read');
    expect(keuzes(open('/people').container)).toEqual(['Eenheden', 'Personen', 'Smoelenboek', 'Orgplaat']);
  });

  it('does not open the orgplaat for someone without the right', () => {
    state.rechten = ['org:read'];
    open('/orgplaat/2027-01-01');
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it('starts on what is there without the right to the units, once the rights are known', () => {
    state.rechten = ['orgplaat:read'];
    state.kringen = [];
    open('/organisatie');
    expect(waar()).toBe('/orgplaat');
  });

  it('waits for the rights before it goes anywhere', () => {
    Object.assign(state, { rechten: [], laden: true });
    open('/organisatie');
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it('takes the chosen unit along to its people', () => {
    const { container } = open('/organisatie?eenheid=abc');
    const control = container.querySelector('nldd-segmented-control')!;
    act(() => void control.dispatchEvent(new CustomEvent('change', { detail: { value: '/smoelenboek' } })));
    expect(waar()).toBe('/smoelenboek?eenheid=abc');
  });
});
