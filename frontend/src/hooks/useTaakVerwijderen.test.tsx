import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import { useTaakVerwijderen } from './useTaakVerwijderen';

const deleteTask = vi.fn();
vi.mock('@/api/tasks', async (orig) => ({
  ...(await orig<typeof import('@/api/tasks')>()),
  deleteTask: (id: string) => deleteTask(id),
}));

/** Een taakregel zoals in de backlog: rechtermuisknop opent het menu. */
function Regel({ onVerwijderd, subtaken }: { onVerwijderd?: (id: string) => void; subtaken?: number }) {
  const verwijderen = useTaakVerwijderen({ onVerwijderd });
  const taak = { id: 't1', title: 'Wet lezen', subtaken };
  return (
    <>
      <div data-testid="taak" onContextMenu={(e) => verwijderen.openMenu(e, taak)}>
        Wet lezen
      </div>
      {verwijderen.element}
    </>
  );
}

const menu = () => document.querySelector('nldd-menu');
const verwijderItem = () => document.querySelector('nldd-menu-item[text="Taak verwijderen"]');
const dialoog = () => document.querySelector('nldd-modal-dialog') as (HTMLElement & { show?: () => void }) | null;

describe('useTaakVerwijderen', () => {
  beforeEach(() => deleteTask.mockReset().mockResolvedValue(undefined));

  it('rechtermuisknop toont het menu, nog zonder iets te verwijderen', () => {
    renderWithProviders(<ToastProvider><Regel /></ToastProvider>);
    fireEvent.contextMenu(screen.getByTestId('taak'), { clientX: 40, clientY: 50 });
    expect(verwijderItem()).not.toBeNull();
    expect(deleteTask).not.toHaveBeenCalled();
  });

  it('sluit het menu zich, bijvoorbeeld met Escape, dan is het weg', () => {
    renderWithProviders(<ToastProvider><Regel /></ToastProvider>);
    fireEvent.contextMenu(screen.getByTestId('taak'), { clientX: 40, clientY: 50 });
    fireEvent(menu()!, Object.assign(new Event('toggle'), { newState: 'closed' }));
    expect(menu()).toBeNull();
  });

  it('verwijderen gaat pas na bevestiging', async () => {
    renderWithProviders(<ToastProvider><Regel /></ToastProvider>);
    fireEvent.contextMenu(screen.getByTestId('taak'), { clientX: 40, clientY: 50 });
    fireEvent(verwijderItem()!, new CustomEvent('select'));

    // Menu weg, bevestiging met de titel van de taak erin; nog niets verwijderd.
    expect(menu()).toBeNull();
    const d = dialoog();
    expect(d?.getAttribute('supporting-text')).toContain('Wet lezen');
    expect(deleteTask).not.toHaveBeenCalled();

    // De knop "Verwijderen" is een nldd-button; de wrapper luistert op de host.
    const knop = [...d!.querySelectorAll('nldd-button')].find((b) => b.getAttribute('text') === 'Verwijder taak')!;
    await act(async () => {
      knop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(deleteTask).toHaveBeenCalledWith('t1');
  });

  it('noemt geen subtaken als die er niet zijn (een casustaak)', () => {
    renderWithProviders(<ToastProvider><Regel /></ToastProvider>);
    fireEvent.contextMenu(screen.getByTestId('taak'), { clientX: 40, clientY: 50 });
    fireEvent(verwijderItem()!, new CustomEvent('select'));
    const tekst = dialoog()?.getAttribute('supporting-text') ?? '';
    expect(tekst).toBe('"Wet lezen" wordt definitief verwijderd, met opmerkingen en bijlagen.');
    expect(tekst).not.toMatch(/subta/);
  });

  it('noemt de subtaken als een taak aan een node ze heeft', () => {
    renderWithProviders(<ToastProvider><Regel subtaken={2} /></ToastProvider>);
    fireEvent.contextMenu(screen.getByTestId('taak'), { clientX: 40, clientY: 50 });
    fireEvent(verwijderItem()!, new CustomEvent('select'));
    expect(dialoog()?.getAttribute('supporting-text')).toContain('met 2 subtaken, opmerkingen en bijlagen');
  });

  it('meldt een gelukte verwijdering, zodat een taakdetail kan sluiten', async () => {
    const onVerwijderd = vi.fn();
    renderWithProviders(<ToastProvider><Regel onVerwijderd={onVerwijderd} /></ToastProvider>);
    fireEvent.contextMenu(screen.getByTestId('taak'), { clientX: 40, clientY: 50 });
    fireEvent(verwijderItem()!, new CustomEvent('select'));
    const knop = [...dialoog()!.querySelectorAll('nldd-button')].find((b) => b.getAttribute('text') === 'Verwijder taak')!;
    await act(async () => {
      knop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onVerwijderd).toHaveBeenCalledWith('t1');
  });
});
