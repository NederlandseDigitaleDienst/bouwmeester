import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useState, type ReactNode } from 'react';
import { expect, it } from 'vitest';
import { LeadDetailProvider, useLeadDetail } from '@/contexts/LeadDetailContext';
import { NodeDetailProvider, useNodeDetail } from '@/contexts/NodeDetailContext';
import { OpdrachtDetailProvider, useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { PersonDetailProvider, usePersonDetail } from '@/contexts/PersonDetailContext';
import { SamenwerkingsverbandDetailProvider, useSamenwerkingsverbandDetail } from '@/contexts/SamenwerkingsverbandDetailContext';
import { TaskDetailProvider, useTaskDetail } from '@/contexts/TaskDetailContext';
import { NodeRedirect } from '@/pages/NodeRedirect';
import { SamenwerkingsverbandRedirect } from '@/pages/SamenwerkingsverbandRedirect';
import { useSkipClosedDetails } from './useDetailStack';
import { useSearchWindow } from './useSearchWindow';
import { useUnderDetails } from './useUnderDetails';

/** What is open, and the address the browser shows for it. */
function Shown() {
  const task = useTaskDetail();
  const node = useNodeDetail();
  const opdracht = useOpdrachtDetail();
  const lead = useLeadDetail();
  const person = usePersonDetail();
  const verband = useSamenwerkingsverbandDetail();
  const navigate = useNavigate();
  const zoeken = useSearchWindow();
  const { pathname, search } = useLocation();
  useSkipClosedDetails([...task.taskEntries, ...person.personEntries, ...node.nodeEntries]);
  const open = [
    task.taskDetailId, node.nodeDetailId, opdracht.opdrachtDetailId, lead.leadDetailId, person.personDetailId, verband.samenwerkingsverbandId,
  ].filter(Boolean);
  return (
    <>
      <output>{[pathname + search, ...open].join(' ')}</output>
      <button onClick={() => task.openTaskDetail('t2')}>open taak</button>
      <button onClick={() => person.openPersonDetail('p2')}>open persoon</button>
      <button onClick={task.closeTaskDetail}>sluit taak</button>
      <button onClick={node.closeNodeDetail}>sluit onderwerp</button>
      <button onClick={person.closePersonDetail}>sluit persoon</button>
      <button onClick={() => navigate('/inbox')}>naar inbox</button>
      <button onClick={zoeken.open}>zoek</button>
      <button onClick={() => navigate('/organisatie?eenheid=e1', { state: { closeDetails: true } })}>naar eenheid</button>
    </>
  );
}

function arrive(address: string, page?: ReactNode) {
  window.history.pushState(null, '', address);
  return load(page);
}

/** What a reload does: a new app on the history entry the browser is at. */
const load = (page?: ReactNode) =>
  render(
    <BrowserRouter>
      <TaskDetailProvider>
        <NodeDetailProvider>
          <OpdrachtDetailProvider>
            <LeadDetailProvider>
              <PersonDetailProvider>
                <SamenwerkingsverbandDetailProvider>
                  <Routes>
                    <Route path="/nodes/:id" element={<NodeRedirect />} />
                    <Route path="/samenwerkingsverbanden/:id" element={<SamenwerkingsverbandRedirect />} />
                    <Route path="*" element={null} />
                  </Routes>
                  <Shown />
                  {page}
                </SamenwerkingsverbandDetailProvider>
              </PersonDetailProvider>
            </LeadDetailProvider>
          </OpdrachtDetailProvider>
        </NodeDetailProvider>
      </TaskDetailProvider>
    </BrowserRouter>,
  );

const rust = () => act(() => new Promise((resolve) => setTimeout(resolve, 80)));
const klik = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await rust();
};
const terug = async () => {
  act(() => window.history.back());
  await rust();
};
const shown = () => screen.getByRole('status').textContent;

it.each([
  ['/tasks?toon=open&task=t1', '/tasks?toon=open&task=t1 t1'],
  ['/opdrachten?instrument_id=i1&opdracht=o1', '/opdrachten?instrument_id=i1&opdracht=o1 o1'],
  ['/initiatieven/i1?lead=l1', '/initiatieven/i1?lead=l1 l1'],
  ['/samenwerkingsverbanden/s1', '/samenwerkingsverbanden?verband=s1 s1'],
  ['/nodes/n1', '/corpus?onderwerp=n1 n1'],
  // Mensen shows the card itself, beside its list.
  ['/organisatie?eenheid=e1&persoon=p1', '/people?eenheid=e1&person=p1'],
  ['/organisatie?persoonskaart=p1', '/organisatie?persoonskaart=p1 p1'],
])('opens %s and keeps it in the address', async (address, outcome) => {
  arrive(address);
  await waitFor(() => expect(shown()).toBe(outcome));
});

// The page of an initiatief, and `/leads` on its way to one, mean something else by it.
it.each(['/initiatieven/i1/mensen?persoon=p1', '/people?person=p1', '/leads?lead=l1'])('leaves %s to the page', async (address) => {
  arrive(address);
  await rust();
  expect(shown()).toBe(address);
});

it('takes a closed one out of the address, also when it came with a link', async () => {
  arrive('/tasks?toon=open&task=t1');
  await rust();
  await klik('sluit taak');
  expect(shown()).toBe('/tasks?toon=open');
});

it('names the window on top, and the one below it again on the way back, also after a reload', async () => {
  const before = arrive('/inbox');
  await klik('open taak');
  await klik('open persoon');
  expect(shown()).toBe('/inbox?persoonskaart=p2 t2 p2');
  before.unmount();
  load();
  await rust();
  expect(shown()).toBe('/inbox?persoonskaart=p2 p2');
  await klik('sluit persoon');
  expect(shown()).toBe('/inbox?task=t2 t2');
  await terug();
  expect(shown()).toBe('/inbox');
});

it('has the window again on the way back to a page it came with', async () => {
  arrive('/tasks?task=t1');
  await rust();
  await klik('naar inbox');
  expect(shown()).toBe('/inbox');
  await terug();
  expect(shown()).toBe('/tasks?task=t1 t1');
});

it.each(['/inbox', '/organisatie'])('finds the card again on the way back from an eenheid, opened on %s from the search', async (page) => {
  arrive(page);
  await klik('zoek');
  await klik('open persoon');
  await klik('naar eenheid');
  expect(shown()).toBe('/organisatie?eenheid=e1');
  await terug();
  expect(shown()).toBe(`${page}?persoonskaart=p2 p2`);
  await klik('sluit persoon');
  expect(shown()).toBe(page);
});

it('finds every window again on the way back, one at a time', async () => {
  arrive('/inbox');
  await klik('open taak');
  await klik('open persoon');
  await klik('naar eenheid');
  await terug();
  expect(shown()).toBe('/inbox?persoonskaart=p2 p2');
  await terug();
  expect(shown()).toBe('/inbox?task=t2 t2');
  await terug();
  expect(shown()).toBe('/inbox');
});

it('keeps the window of a page that is ready late under the detail of the address', async () => {
  function Page() {
    const [isReady, setReady] = useState(false);
    return <button onClick={() => setReady(true)}>{useUnderDetails(isReady) ? 'stuk open' : 'stuk wacht'}</button>;
  }
  arrive('/parlementair?item=i1&onderwerp=n1', <Page />);
  await rust();
  await klik('stuk wacht');
  expect(screen.getByText('stuk wacht')).toBeTruthy();
  await klik('sluit onderwerp');
  expect(screen.getByText('stuk open')).toBeTruthy();
  // Open first, it stays open under what is opened from it.
  await klik('open persoon');
  expect(screen.getByText('stuk open')).toBeTruthy();
});
