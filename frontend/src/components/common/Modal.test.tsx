import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { Modal } from './Modal';

/**
 * The modal renders `nldd-window` + `nldd-page`, so these assert the contract
 * rather than the markup.
 *
 * Three things belong in the Playwright suite instead, because jsdom cannot
 * reach them:
 *
 *  - Escape and the backdrop click are the native <dialog>'s own behaviour.
 *    jsdom does not implement `showModal`, so there is no dialog to press
 *    Escape against.
 *  - The close button lives in nldd-top-title-bar's shadow root, which Lit
 *    never renders under jsdom, so there is no button to click.
 *  - The window is always mounted (it opens and closes through show()/hide()
 *    so the animation plays), so the closed state is "not open", not "not
 *    rendered".
 */
describe('Modal', () => {
  const win = (container: HTMLElement) => container.querySelector('nldd-window');
  const bar = (container: HTMLElement) => container.querySelector('nldd-top-title-bar');

  it('stays mounted but closed when not open', () => {
    const { container } = render(
      <Modal open={false} onClose={vi.fn()} title="Test">
        Content
      </Modal>,
    );
    // Mounted, so the enter animation has something to animate.
    expect(win(container)).toBeInTheDocument();
    expect(win(container)).not.toHaveAttribute('open');
  });

  it('puts the title on the title bar', () => {
    const { container } = render(
      <Modal open onClose={vi.fn()} title="Bewerken">
        <p>Modal inhoud</p>
      </Modal>,
    );
    expect(bar(container)).toHaveAttribute('text', 'Bewerken');
    expect(screen.getByText('Modal inhoud')).toBeInTheDocument();
  });

  it('names the window for assistive technology', () => {
    const { container } = render(
      <Modal open onClose={vi.fn()} title="Taak bewerken">
        Content
      </Modal>,
    );
    expect(win(container)).toHaveAttribute('accessible-label', 'Taak bewerken');
  });

  it('renders the footer in the page footer slot', () => {
    render(
      <Modal open onClose={vi.fn()} title="Test" footer={<button>Opslaan</button>}>
        Body
      </Modal>,
    );
    const action = screen.getByText('Opslaan');
    expect(action).toBeInTheDocument();
    expect(action.closest('[slot="footer"]')).not.toBeNull();
  });

  it('offers a dismiss button when closeable', () => {
    const { container } = render(
      <Modal open onClose={vi.fn()} title="Sluiten">
        Content
      </Modal>,
    );
    expect(bar(container)).toHaveAttribute('dismiss-text', 'Sluiten');
  });

  it('offers no dismiss and no light dismiss when not closeable', () => {
    const { container } = render(
      <Modal open closeable={false} onClose={vi.fn()} title="Vast">
        Content
      </Modal>,
    );
    expect(bar(container)).not.toHaveAttribute('dismiss-text');
    // A click on the backdrop must not throw away work either.
    expect(win(container)).toHaveAttribute('no-light-dismiss');
  });

  it('shows a back affordance only with both a label and a handler', () => {
    const withBoth = render(
      <Modal open onClose={vi.fn()} title="Sub" backLabel="Taak" onBack={vi.fn()}>
        Content
      </Modal>,
    );
    expect(bar(withBoth.container)).toHaveAttribute('back-text', 'Terug naar Taak');

    const labelOnly = render(
      <Modal open onClose={vi.fn()} title="Sub" backLabel="Taak">
        Content
      </Modal>,
    );
    expect(bar(labelOnly.container)).not.toHaveAttribute('back-text');
  });

  it('becomes a full-height side sheet at the document root when placed left or right', () => {
    const { container } = render(
      <Modal open onClose={vi.fn()} title="Taak" placement="left">
        Paneelinhoud
      </Modal>,
    );
    // Geen zwevend venster: dat is begrensd op schermhoogte min de marge.
    expect(win(container)).toBeNull();
    const sheet = document.body.querySelector('nldd-sheet');
    expect(sheet).toHaveAttribute('placement', 'left');
    expect(sheet).toHaveAttribute('accessible-label', 'Taak');
    // Aan de wortel, niet in de flow van de pagina.
    expect(sheet?.parentElement).toBe(document.body);
    expect(screen.getByText('Paneelinhoud')).toBeInTheDocument();
  });

  it('puts toolbar actions inside the title bar', () => {
    const { container } = render(
      <Modal open onClose={vi.fn()} title="Taak" toolbar={<button slot="toolbar">Bewerken</button>}>
        Content
      </Modal>,
    );
    expect(screen.getByText('Bewerken').closest('nldd-top-title-bar')).toBe(bar(container));
  });

  it('puts content that fills the window straight in the page, without padding', () => {
    const { container } = render(
      <Modal open fill onClose={vi.fn()} title="Gesprek">
        <p>Vult het venster</p>
      </Modal>,
    );
    // nldd-messenger only takes the room of the page as its direct child.
    expect(screen.getByText('Vult het venster').parentElement?.localName).toBe('nldd-page');
    expect(win(container)).toHaveAttribute('height');
  });

  it('names the entity type as supporting text', () => {
    const { container } = render(
      <Modal open onClose={vi.fn()} title="Iets" entityLabel="Taak">
        Content
      </Modal>,
    );
    expect(bar(container)).toHaveAttribute('supporting-text', 'Taak');
  });

  describe('focus terug na sluiten', () => {
    // Een knop die het venster opent, en een venster dat bij sluiten uit de
    // DOM gaat, zoals Taak toevoegen.
    function Opener({ open, onClose = vi.fn() }: { open: boolean; onClose?: () => void }) {
      return (
        <>
          <button type="button">Taak toevoegen</button>
          <button type="button">Iets anders</button>
          {open && (
            <Modal open onClose={onClose} title="Taak toevoegen">
              <input aria-label="Taak" />
            </Modal>
          )}
        </>
      );
    }
    const knop = () => screen.getByText('Taak toevoegen', { selector: 'button' });
    const flush = () => act(async () => {});

    it('gaat terug naar de knop als het venster uit de DOM gaat', async () => {
      const { rerender } = render(<Opener open={false} />);
      knop().focus();
      rerender(<Opener open />);
      // Het venster pakt de focus (in de browser doet show() dat).
      screen.getByLabelText('Taak').focus();
      rerender(<Opener open={false} />);
      await flush();
      expect(knop()).toHaveFocus();
    });

    it('gaat terug naar de knop als het venster dichtgaat maar blijft staan', async () => {
      function Blijvend({ open }: { open: boolean }) {
        return (
          <>
            <button type="button">Taak toevoegen</button>
            <Modal open={open} onClose={vi.fn()} title="Taak toevoegen">
              <input aria-label="Taak" />
            </Modal>
          </>
        );
      }
      const { rerender } = render(<Blijvend open={false} />);
      knop().focus();
      rerender(<Blijvend open />);
      screen.getByLabelText('Taak').focus();
      rerender(<Blijvend open={false} />);
      await flush();
      expect(knop()).toHaveFocus();
    });

    it('laat de focus staan als die al ergens anders is', async () => {
      const { rerender } = render(<Opener open={false} />);
      knop().focus();
      rerender(<Opener open />);
      screen.getByText('Iets anders').focus();
      rerender(<Opener open={false} />);
      await flush();
      expect(screen.getByText('Iets anders')).toHaveFocus();
    });
  });
});

describe('Modal op de telefoon', () => {
  afterEach(() => vi.restoreAllMocks());
  const phone = () =>
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
    );

  it('schuift als sheet van onderen in beeld', () => {
    phone();
    render(<Modal open onClose={() => {}} title="Taak">inhoud</Modal>);
    expect(document.querySelector('nldd-sheet')).toHaveAttribute('placement', 'bottom');
    expect(document.querySelector('nldd-window')).toBeNull();
  });

  it('blijft een venster als het niet gesloten mag worden', () => {
    phone();
    render(<Modal open onClose={() => {}} title="Taak" closeable={false}>inhoud</Modal>);
    expect(document.querySelector('nldd-sheet')).toBeNull();
    expect(document.querySelector('nldd-window')).not.toBeNull();
  });

  it('houdt formulier en sheet vast als sluiten tijdens het opslaan even niet mag', () => {
    phone();
    const onClose = vi.fn();
    const modal = (closeable: boolean) => (
      <Modal open onClose={onClose} title="Taak" closeable={closeable}><input defaultValue="" /></Modal>
    );
    const { rerender } = render(modal(true));
    const sheet = document.querySelector('nldd-sheet') as HTMLElement & { show?: () => void };
    sheet.querySelector('input')!.value = 'half ingevuld';
    rerender(modal(false));
    expect(document.querySelector('nldd-sheet')).toBe(sheet);
    expect(sheet.querySelector('input')!.value).toBe('half ingevuld');

    // Een tik ernaast sluit het element zelf; het komt dan terug.
    sheet.show = vi.fn();
    act(() => void sheet.dispatchEvent(new CustomEvent('close')));
    expect(onClose).not.toHaveBeenCalled();
    expect(sheet.show).toHaveBeenCalled();
  });
});
