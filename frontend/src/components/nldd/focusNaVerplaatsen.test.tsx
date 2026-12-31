import { useRef, useState } from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useFocusNaVerplaatsen } from './events';

/** Bouwt de kaart opnieuw op in de andere kolom, zoals de borden doen. */
function Bord() {
  const ref = useRef<HTMLElement>(null);
  const [kolom, setKolom] = useState('a');
  const houdFocus = useFocusNaVerplaatsen(ref);
  const verplaats = () => {
    houdFocus(document.querySelector<HTMLElement>('[data-id="1"]')!, '[data-id="1"]', 'b');
    setTimeout(() => act(() => setKolom('b')), 20);
  };
  return (
    <>
      <nldd-kanban ref={ref}>
        {['a', 'b'].map((k) => (
          <nldd-kanban-column key={k} value={k} text={k}>
            {kolom === k && <div data-id="1" tabIndex={-1} />}
          </nldd-kanban-column>
        ))}
      </nldd-kanban>
      <input aria-label="elders" />
      <span data-testid="verplaats" onClick={verplaats} />
    </>
  );
}

const kaart = () => document.querySelector<HTMLElement>('[data-id="1"]')!;
const inKolomB = () => waitFor(() => expect(kaart().parentElement).toHaveAttribute('value', 'b'));

describe('useFocusNaVerplaatsen', () => {
  it('zet de focus op de kaart in zijn nieuwe kolom', async () => {
    const { getByTestId } = render(<Bord />);
    kaart().focus();
    fireEvent.click(getByTestId('verplaats'));
    await inKolomB();
    await waitFor(() => expect(kaart()).toHaveFocus());
  });

  it('laat de focus staan als die intussen ergens anders is', async () => {
    const { getByTestId, getByLabelText } = render(<Bord />);
    kaart().focus();
    fireEvent.click(getByTestId('verplaats'));
    getByLabelText('elders').focus();
    await inKolomB();
    await new Promise((r) => setTimeout(r, 50));
    expect(getByLabelText('elders')).toHaveFocus();
  });
});
