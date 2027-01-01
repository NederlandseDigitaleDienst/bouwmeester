import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { PersonDetailProvider, usePersonDetail } from './PersonDetailContext';

function Probe() {
  const { personDetailId } = usePersonDetail();
  const { pathname, search } = useLocation();
  return <p>{`${personDetailId} ${pathname}${search}`}</p>;
}

const arrive = (address: string) =>
  render(
    <MemoryRouter initialEntries={[address]}>
      <PersonDetailProvider><Probe /></PersonDetailProvider>
    </MemoryRouter>,
  );

describe('PersonDetailProvider', () => {
  it.each([
    ['/organisatie?eenheid=e1&persoon=p1', 'p1 /organisatie?eenheid=e1'],
  ])('opens the card for an existing link: %s', (address, outcome) => {
    arrive(address);
    expect(screen.getByText(outcome)).toBeInTheDocument();
  });

  it('leaves the card in the address of Mensen to that page', () => {
    arrive('/people?person=p1');
    expect(screen.getByText('null /people?person=p1')).toBeInTheDocument();
  });

  it('leaves the same word on another page alone', () => {
    arrive('/tasks?person=p1');
    expect(screen.getByText('null /tasks?person=p1')).toBeInTheDocument();
  });
});
