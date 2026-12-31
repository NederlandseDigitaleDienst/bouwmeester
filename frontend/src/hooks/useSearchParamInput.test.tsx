import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSearchParamInput } from './useSearchParamInput';

function setup(entry: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>
  );
  const { result } = renderHook(
    () => ({ field: useSearchParamInput('q'), location: useLocation(), navigate: useNavigate() }),
    { wrapper },
  );
  return result;
}

describe('useSearchParamInput', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps every letter, however the typing falls against the delay', () => {
    const t = setup('/corpus?view=graph');
    let typed = '';
    for (const [i, letter] of [...'digitalisering'].entries()) {
      typed += letter;
      act(() => t.current.field.onInput(typed));
      act(() => vi.advanceTimersByTime(190 + (i % 3) * 10));
      expect(t.current.field.input).toBe(typed);
    }
    act(() => vi.advanceTimersByTime(200));
    expect(t.current.location.search).toBe('?view=graph&q=digitalisering');
    expect(t.current.field.query).toBe('digitalisering');
  });

  it('lets a link to the page without a search clear the field', () => {
    const t = setup('/corpus?q=AI');
    expect(t.current.field.input).toBe('AI');
    act(() => t.current.navigate('/corpus'));
    act(() => vi.advanceTimersByTime(1000));
    expect(t.current.field.input).toBe('');
    expect(t.current.location.search).toBe('');
  });
});
