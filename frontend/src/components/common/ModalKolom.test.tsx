import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveKolom } from '@/hooks/useKolom';
import { useUIStore } from '@/store/ui';
import { Modal } from './Modal';

let host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  useUIStore.setState({ inspectorHost: host, chatOpen: false });
});
afterEach(() => {
  host.remove();
  useUIStore.setState({ inspectorHost: null, chatOpen: false });
});

const show = (props: Partial<Parameters<typeof Modal>[0]> = {}) =>
  render(
    <MemoryRouter>
      <Modal open kolom title="Digitale Overheid" onClose={vi.fn()} {...props}>{props.children ?? 'inhoud'}</Modal>
    </MemoryRouter>,
  );

describe('a Modal as the third column', () => {
  it('stands in the split view and not in a sheet, and waits behind the assistant', () => {
    show();
    const pane = host.querySelector('[slot="inspector"]')!;
    expect(pane.textContent).toContain('inhoud');
    expect(document.querySelector('nldd-sheet')).toBeNull();
    act(() => useUIStore.getState().setChatOpen(true));
    expect(pane.hasAttribute('hidden')).toBe(true);
  });

  it('asks before something else takes the place of text that is not saved', () => {
    show({ form: true, dirty: true });
    const next = vi.fn();
    act(() => leaveKolom(next));
    expect(next).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toContain('Wijzigingen weggooien?');
  });

  it('goes on at once when there is nothing to lose', () => {
    show();
    const next = vi.fn();
    act(() => leaveKolom(next));
    expect(next).toHaveBeenCalledOnce();
  });

  it('opens a window from the column outside of it, so that it keeps its way out', () => {
    show({ children: <Modal open title="Team toevoegen" onClose={vi.fn()}>formulier</Modal> });
    const pane = host.querySelector('[slot="inspector"]')!;
    expect(pane.querySelector('nldd-window')).toBeNull();
    expect(document.querySelector('nldd-window')?.textContent).toContain('formulier');
  });
});
