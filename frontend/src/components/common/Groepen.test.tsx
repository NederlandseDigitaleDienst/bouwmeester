import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Groepen } from './Groepen';

afterEach(() => vi.unstubAllGlobals());

it('draws the groups that fill the screen, and one more each time the end comes near', () => {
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
  const sizes = [3, 40, 1, 5];
  render(
    <Groepen groepen={sizes} aantal={(n) => n}>
      {(n) => <p key={n}>groep van {n}</p>}
    </Groepen>,
  );
  const drawn = () => screen.getAllByText(/^groep van/).length;
  expect(drawn()).toBe(2);
  act(() => near!());
  expect(drawn()).toBe(4);
});
