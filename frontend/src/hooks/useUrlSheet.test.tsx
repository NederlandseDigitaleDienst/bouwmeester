import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { useUrlSheet } from './useUrlSheet';

function setup(entries: string[]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={entries}>{children}</MemoryRouter>
  );
  const { result } = renderHook(() => ({ sheet: useUrlSheet(), location: useLocation() }), { wrapper });
  return {
    sheet: () => result.current.sheet,
    url: () => result.current.location.pathname + result.current.location.search,
  };
}

describe('useUrlSheet', () => {
  it('goes back one step in the sheet, and keeps the other parameters', () => {
    const t = setup(['/organisatie?kring=a']);
    act(() => t.sheet().push('eenheid', '1'));
    act(() => t.sheet().push('persoon', '2'));
    expect(t.url()).toBe('/organisatie?kring=a&eenheid=1&persoon=2');
    act(() => t.sheet().back('persoon'));
    expect(t.url()).toBe('/organisatie?kring=a&eenheid=1');
  });

  it('closes all steps at once, back to the list', () => {
    const t = setup(['/organisatie']);
    act(() => t.sheet().push('eenheid', '1'));
    act(() => t.sheet().push('persoon', '2'));
    act(() => t.sheet().close('eenheid', 'persoon'));
    expect(t.url()).toBe('/organisatie');
  });

  it('stays on the screen when the sheet was opened from a link', () => {
    const t = setup(['/inbox', '/organisatie?eenheid=1&persoon=2']);
    act(() => t.sheet().back('persoon'));
    expect(t.url()).toBe('/organisatie?eenheid=1');
    act(() => t.sheet().close('eenheid', 'persoon'));
    expect(t.url()).toBe('/organisatie');
  });
});
