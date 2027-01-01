import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useDetailStack, useSkipClosedDetails } from '@/hooks/useDetailStack';
import { Modal } from './Modal';

/** A page with a detail and a form, which can also be opened over the detail. */
function Page() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [bezig, setBezig] = useState(false);
  const detail = useDetailStack<string>('task', (id) => id);
  useSkipClosedDetails(detail.stack);
  return (
    <>
      <output>{[pathname, detail.top?.item, open && 'formulier'].filter(Boolean).join(' ')}</output>
      <button onClick={() => detail.open('detail')}>detail</button>
      <button onClick={() => setOpen(true)}>nieuw</button>
      <button onClick={() => setBezig(true)}>bezig</button>
      <Modal form open={open} closeable={!bezig} onClose={() => setOpen(false)} title="Nieuw">
        <input aria-label="Naam" />
        <button onClick={() => setOpen(false)}>opslaan</button>
        <button
          onClick={() => {
            detail.open('nieuw-ding');
            setOpen(false);
          }}
        >
          opslaan en openen
        </button>
      </Modal>
    </>
  );
}

const shown = () => document.querySelector('output')!.textContent;
const klik = (name: string) => fireEvent.click(screen.getByText(name));
const rust = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
const terug = async () => {
  act(() => window.history.back());
  await rust();
};
const vulIn = () => fireEvent.input(screen.getByLabelText('Naam'), { target: { value: 'Iets' } });
const dialoog = () => document.querySelector('nldd-modal-dialog')!;
const knop = (tekst: string) => fireEvent.click(document.querySelector(`nldd-modal-dialog nldd-button[text="${tekst}"]`)!);

beforeEach(() => {
  window.history.pushState(null, '', '/inbox');
  window.history.pushState(null, '', '/taken');
  render(
    <BrowserRouter>
      <Page />
    </BrowserRouter>,
  );
});

// A form that is still open steps back when it goes: not into the next test.
afterEach(async () => {
  cleanup();
  await rust();
});

describe('Modal met form', () => {
  // The dialog element is a shell in jsdom, so watch what React asks of it.
  const metVraag = () => {
    const el = dialoog() as HTMLElement & { show?: () => void; hide?: () => void };
    el.show = () => el.setAttribute('data-open', '');
    el.hide = () => el.removeAttribute('data-open');
  };

  it('closes an untouched form on back, and only then leaves the page', async () => {
    klik('nieuw');
    await rust();
    await terug();
    expect(shown()).toBe('/taken');
    await terug();
    expect(shown()).toBe('/inbox');
  });

  it('asks first when something was filled in', async () => {
    klik('nieuw');
    await rust();
    metVraag();
    vulIn();
    await terug();
    expect(shown()).toBe('/taken formulier');
    expect(dialoog()).toHaveAttribute('data-open');

    knop('Verder bewerken');
    await rust();
    expect(dialoog()).not.toHaveAttribute('data-open');
    expect(shown()).toBe('/taken formulier');

    // The next time as well, and then away with it.
    await terug();
    expect(dialoog()).toHaveAttribute('data-open');
    knop('Weggooien');
    await rust();
    expect(shown()).toBe('/taken');
    await terug();
    expect(shown()).toBe('/inbox');
  });

  it('asks on the close button too', async () => {
    klik('nieuw');
    await rust();
    metVraag();
    vulIn();
    fireEvent(document.querySelector('nldd-top-title-bar')!, new CustomEvent('dismiss'));
    await rust();
    expect(dialoog()).toHaveAttribute('data-open');
    expect(shown()).toBe('/taken formulier');
  });

  it('does not ask after saving, and leaves no step behind', async () => {
    klik('nieuw');
    await rust();
    vulIn();
    klik('opslaan');
    await rust();
    expect(shown()).toBe('/taken');
    await terug();
    expect(shown()).toBe('/inbox');
  });

  it('stays while it is saving', async () => {
    klik('nieuw');
    await rust();
    klik('bezig');
    await terug();
    expect(shown()).toBe('/taken formulier');
  });

  it('goes back to the detail it was opened over', async () => {
    klik('detail');
    await rust();
    klik('nieuw');
    await rust();
    await terug();
    expect(shown()).toBe('/taken detail');
    await terug();
    expect(shown()).toBe('/taken');
  });

  it('is not in the way when saving opens the new detail', async () => {
    klik('nieuw');
    await rust();
    klik('opslaan en openen');
    await rust();
    expect(shown()).toBe('/taken nieuw-ding');
    await terug();
    await rust();
    expect(shown()).toBe('/taken');
    await terug();
    expect(shown()).toBe('/inbox');
  });
});
