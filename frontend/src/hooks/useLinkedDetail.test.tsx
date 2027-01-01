import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { OpdrachtDetailProvider, useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { SamenwerkingsverbandDetailProvider, useSamenwerkingsverbandDetail } from '@/contexts/SamenwerkingsverbandDetailContext';
import { SamenwerkingsverbandRedirect } from '@/pages/SamenwerkingsverbandRedirect';

function Probe() {
  const { opdrachtDetailId } = useOpdrachtDetail();
  const { samenwerkingsverbandId } = useSamenwerkingsverbandDetail();
  const { pathname, search } = useLocation();
  return <p>{`${opdrachtDetailId} ${samenwerkingsverbandId} ${pathname}${search}`}</p>;
}

it.each([
  ['/opdrachten?opdracht=o1', 'o1 null /opdrachten'],
  ['/opdrachten?instrument_id=i1&opdracht=o1', 'o1 null /opdrachten?instrument_id=i1'],
  ['/samenwerkingsverbanden/s1', 'null s1 /samenwerkingsverbanden'],
  ['/tasks?opdracht=o1', 'null null /tasks?opdracht=o1'],
])('opens what %s names, and takes it out of the address', (address, outcome) => {
  render(
    <MemoryRouter initialEntries={[address]}>
      <OpdrachtDetailProvider>
        <SamenwerkingsverbandDetailProvider>
          <Routes>
            <Route path="/samenwerkingsverbanden/:id" element={<SamenwerkingsverbandRedirect />} />
            <Route path="*" element={null} />
          </Routes>
          <Probe />
        </SamenwerkingsverbandDetailProvider>
      </OpdrachtDetailProvider>
    </MemoryRouter>,
  );
  expect(screen.getByText(outcome)).toBeInTheDocument();
});
