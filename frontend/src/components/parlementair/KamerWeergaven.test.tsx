import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { expect, it } from 'vitest';
import { isCurrentPath } from '@/utils/navigation';
import { KamerWeergaven } from './KamerWeergaven';

function Waar() {
  const { pathname, search } = useLocation();
  return <p>{pathname + search}</p>;
}

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<KamerWeergaven />}>
          <Route path="/parlementair" element={<Waar />} />
          <Route path="/debatten" element={<Waar />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const gekozen = (container: HTMLElement) => container.querySelector('nldd-segmented-control')?.getAttribute('value');

it('an old link opens the same page, with what it points at', () => {
  const { container } = open('/parlementair?item=1');
  expect(screen.getByText('/parlementair?item=1')).toBeTruthy();
  expect(gekozen(container)).toBe('/parlementair');
  expect(gekozen(open('/debatten').container)).toBe('/debatten');
});

it('choosing the other view goes there, without the opened item', () => {
  const { container } = open('/parlementair?item=1');
  fireEvent(container.querySelector('nldd-segmented-control')!, new CustomEvent('change', { detail: { value: '/debatten' } }));
  expect(screen.getByText('/debatten')).toBeTruthy();
});

it('both belong to Kamer in the navigation', () => {
  expect(isCurrentPath('/parlementair', '/parlementair')).toBe(true);
  expect(isCurrentPath('/debatten', '/parlementair')).toBe(true);
});
