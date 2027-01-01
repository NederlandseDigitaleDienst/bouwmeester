import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeadDetailProvider, useLeadDetail } from '@/contexts/LeadDetailContext';
import { NodeDetailProvider } from '@/contexts/NodeDetailContext';
import { OpdrachtDetailProvider } from '@/contexts/OpdrachtDetailContext';
import { PersonDetailProvider, usePersonDetail } from '@/contexts/PersonDetailContext';
import { SamenwerkingsverbandDetailProvider } from '@/contexts/SamenwerkingsverbandDetailContext';
import { TaskDetailProvider, useTaskDetail } from '@/contexts/TaskDetailContext';
import { DetailModals } from './DetailModals';
import { DetailVenster } from './DetailVenster';

/** The real windows fetch a lot; what counts here is the frame they all share. */
function venster(soort: string, titel: string) {
  return function Venster({ open, onClose, ...rest }: { open: boolean; onClose: () => void } & Record<string, unknown>) {
    const id = (rest.leadId ?? rest.taskId ?? rest.personId ?? null) as string | null;
    return <DetailVenster id={id} open={open} onClose={onClose} soort={soort} titel={id ? titel : undefined}>{null}</DetailVenster>;
  };
}
vi.mock('@/components/leads/LeadDetailPanel', () => ({ LeadDetailPanel: venster('Lead', 'Proef met een gemeente') }));
vi.mock('@/components/tasks/TaskDetailModal', () => ({ TaskDetailModal: venster('Taak', 'Bel de gemeente') }));
vi.mock('@/components/people/PersonDetailModal', () => ({ PersonDetailModal: venster('Persoon', 'Noor Voorbeeld') }));
vi.mock('@/components/opdrachten/OpdrachtCreateModal', () => ({ OpdrachtCreateModal: () => null }));
vi.mock('@/contexts/OpdrachtCreateContext', () => ({ useOpdrachtCreate: () => ({ isOpen: false }) }));

function Page() {
  const { openLeadDetail } = useLeadDetail();
  const { openTaskDetail } = useTaskDetail();
  const { openPersonDetail } = usePersonDetail();
  const { pathname, search } = useLocation();
  return (
    <>
      <output>{pathname + search}</output>
      <button onClick={() => openLeadDetail('lead')}>lead</button>
      <button onClick={() => openTaskDetail('taak')}>taak</button>
      <button onClick={() => openPersonDetail('persoon')}>persoon</button>
      <DetailModals />
    </>
  );
}

const rust = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
const klik = async (name: string) => {
  fireEvent.click(screen.getByText(name, { selector: 'button' }));
  await rust();
};
const balk = (titel: string) => document.querySelector(`nldd-top-title-bar[text="${titel}"]`);
const meld = async (titel: string, wat: 'back' | 'dismiss') => {
  await act(async () => void balk(titel)!.dispatchEvent(new CustomEvent(wat)));
  await rust();
};

beforeEach(() => {
  window.history.pushState(null, '', '/inbox');
  render(
    <BrowserRouter>
      <TaskDetailProvider><NodeDetailProvider><OpdrachtDetailProvider><LeadDetailProvider>
        <PersonDetailProvider><SamenwerkingsverbandDetailProvider><Page /></SamenwerkingsverbandDetailProvider></PersonDetailProvider>
      </LeadDetailProvider></OpdrachtDetailProvider></NodeDetailProvider></TaskDetailProvider>
    </BrowserRouter>,
  );
});

describe('the way back in a window', () => {
  it('has none when it was opened from the page', async () => {
    await klik('lead');
    expect(balk('Proef met een gemeente')).toBeTruthy();
    expect(balk('Proef met een gemeente')!.hasAttribute('back-text')).toBe(false);
  });

  it('names the window it was opened from, and goes back one at a time', async () => {
    await klik('lead');
    await klik('taak');
    await klik('persoon');
    expect(balk('Noor Voorbeeld')!.getAttribute('back-text')).toBe('Terug naar Bel de gemeente');
    await meld('Noor Voorbeeld', 'back');
    expect(balk('Noor Voorbeeld')).toBeNull();
    expect(balk('Bel de gemeente')!.getAttribute('back-text')).toBe('Terug naar Proef met een gemeente');
    await meld('Bel de gemeente', 'back');
    expect(balk('Bel de gemeente')).toBeNull();
    expect(balk('Proef met een gemeente')!.hasAttribute('back-text')).toBe(false);
  });

  it('closes them all at once, and leaves no step behind', async () => {
    await klik('lead');
    await klik('taak');
    await meld('Bel de gemeente', 'dismiss');
    await waitFor(() => expect(balk('Proef met een gemeente')).toBeNull());
    expect(balk('Bel de gemeente')).toBeNull();
    await waitFor(() => expect(window.history.state?.usr?.detailDepth ?? 0).toBe(0));
    expect(screen.getByRole('status').textContent).toBe('/inbox');
  });
});
