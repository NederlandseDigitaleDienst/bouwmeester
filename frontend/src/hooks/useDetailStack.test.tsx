import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { guardLeaving } from '@/utils/leaving';
import { useDetailStack, useSkipClosedDetails } from './useDetailStack';

/** A page with two kinds of details, like a task that opens its opdracht. */
function Page() {
  const taken = useDetailStack<string>('task', (id) => id);
  const opdrachten = useDetailStack<string>('opdracht', (id) => id);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  useSkipClosedDetails([...taken.stack, ...opdrachten.stack]);
  return (
    <>
      <output>{[pathname + search, taken.top?.item, opdrachten.top?.item].filter(Boolean).join(' ')}</output>
      <button onClick={() => taken.open('taak-a')}>taak a</button>
      <button onClick={() => taken.open('taak-b')}>taak b</button>
      <button onClick={() => opdrachten.open('opdracht')}>opdracht</button>
      <button onClick={taken.close}>sluit taak</button>
      <button onClick={opdrachten.close}>sluit opdracht</button>
      <button
        onClick={() => {
          opdrachten.close();
          navigate('/nodes');
        }}
      >
        sluit en ga verder
      </button>
    </>
  );
}

const shown = () => screen.getByRole('status').textContent;
const klik = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const terug = () => act(() => window.history.back());
/** Lets a step back in the browser happen, or shows that there was none. */
const rust = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

beforeEach(() => {
  window.history.pushState(null, '', '/inbox');
  window.history.pushState(null, '', '/opdrachten?jaar=2027');
  render(
    <BrowserRouter>
      <Page />
    </BrowserRouter>,
  );
});

describe('useDetailStack', () => {
  it('closes the detail on back, and only then leaves the page', async () => {
    klik('opdracht');
    await waitFor(() => expect(shown()).toBe('/opdrachten?jaar=2027&opdracht=opdracht opdracht'));
    terug();
    await waitFor(() => expect(shown()).toBe('/opdrachten?jaar=2027'));
    terug();
    await waitFor(() => expect(shown()).toBe('/inbox'));
  });

  it('leaves no step behind after the close button, also when it reports twice', async () => {
    klik('opdracht');
    await rust();
    klik('sluit opdracht');
    klik('sluit opdracht');
    await rust();
    expect(shown()).toBe('/opdrachten?jaar=2027');
    terug();
    await waitFor(() => expect(shown()).toBe('/inbox'));
  });

  it('asks before another of the same kind takes the place of unsaved text', async () => {
    klik('taak a');
    await rust();
    let yes = () => {};
    const release = guardLeaving((next) => { yes = next; }, 'taak-a');
    klik('opdracht');
    await rust();
    expect(shown()).toContain('taak-a opdracht');
    klik('taak b');
    await rust();
    expect(shown()).toContain('taak-a opdracht');
    act(() => yes());
    await waitFor(() => expect(shown()).toContain('task=taak-b'));
    release();
  });

  it('goes back one detail at a time', async () => {
    klik('taak a');
    await rust();
    klik('taak b');
    await rust();
    klik('opdracht');
    await waitFor(() => expect(shown()).toBe('/opdrachten?jaar=2027&opdracht=opdracht taak-b opdracht'));
    terug();
    await waitFor(() => expect(shown()).toBe('/opdrachten?jaar=2027&task=taak-b taak-b'));
    terug();
    await waitFor(() => expect(shown()).toBe('/opdrachten?jaar=2027&task=taak-a taak-a'));
  });

  it('closes a row of details of one kind at once, without steps that do nothing', async () => {
    klik('taak a');
    await rust();
    klik('taak b');
    await rust();
    klik('sluit taak');
    // Twice: the step over the first detail follows on the step back.
    await rust();
    await rust();
    expect(shown()).toBe('/opdrachten?jaar=2027');
    terug();
    await waitFor(() => expect(shown()).toBe('/inbox'));
  });

  it('does not undo a navigation that closes the detail', async () => {
    klik('opdracht');
    await rust();
    klik('sluit en ga verder');
    await rust();
    expect(shown()).toBe('/nodes');
    terug();
    await waitFor(() => expect(shown()).toBe('/opdrachten?jaar=2027'));
    await rust();
    terug();
    await waitFor(() => expect(shown()).toBe('/inbox'));
  });
});
