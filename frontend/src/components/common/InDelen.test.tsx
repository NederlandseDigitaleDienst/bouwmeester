import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InDelen } from './InDelen';

const rows = Array.from({ length: 200 }, (_, i) => `rij ${i}`);
const show = () =>
  render(
    <InDelen rows={rows} wat="rijen">
      {(shown) => shown.map((row) => <p key={row}>{row}</p>)}
    </InDelen>,
  );

afterEach(() => vi.unstubAllGlobals());

it('draws a screenful, and more by itself once the end comes near', () => {
  let near: (() => void) | undefined;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        near = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  show();
  const first = screen.getAllByText(/^rij /).length;
  expect(first).toBeLessThan(20);
  act(() => near!());
  expect(screen.getAllByText(/^rij /).length).toBeGreaterThan(first);
});

it('draws short lists whole, without a button', () => {
  render(<InDelen rows={rows.slice(0, 5)} wat="rijen">{(shown) => <p>{shown.length} getoond</p>}</InDelen>);
  expect(screen.getByText('5 getoond')).toBeInTheDocument();
  expect(document.querySelector('nldd-button')).toBeNull();
});
