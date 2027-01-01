import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Modal } from '@/components/common/Modal';
import { useGaNaar } from './useOpenDing';

function Page({ dirty }: { dirty: boolean }) {
  const gaNaar = useGaNaar();
  return (
    <>
      <button onClick={() => gaNaar('/organisatie')}>ga</button>
      <output>{useLocation().pathname}</output>
      <Modal open title="Taak" placement="right" form={dirty} dirty={dirty || undefined} onClose={vi.fn()}>tekst</Modal>
    </>
  );
}
const show = (dirty: boolean) => render(<MemoryRouter initialEntries={['/tasks']}><Page dirty={dirty} /></MemoryRouter>);

it('asks first when a window holds text that is not saved', () => {
  show(true);
  fireEvent.click(screen.getByText('ga'));
  expect(screen.getByRole('status').textContent).toBe('/tasks');
  expect(document.body.innerHTML).toContain('Wijzigingen weggooien?');
});

it('goes there at once when nothing is lost', () => {
  show(false);
  fireEvent.click(screen.getByText('ga'));
  expect(screen.getByRole('status').textContent).toBe('/organisatie');
});
