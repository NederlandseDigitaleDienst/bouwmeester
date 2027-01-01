import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { expect, it } from 'vitest';
import { NodeRedirect } from '@/pages/NodeRedirect';
import { NodeDetailProvider, useNodeDetail } from './NodeDetailContext';

function Shown() {
  const { nodeDetailId, nodeStartTab, openNodeDetail, backNodeDetail, closeNodeDetail } = useNodeDetail();
  const { pathname, state } = useLocation();
  return (
    <>
      <output>{[pathname, nodeDetailId, nodeDetailId && nodeStartTab, state?.openNode && 'state'].filter(Boolean).join(' ')}</output>
      <button onClick={() => openNodeDetail('b', 'A')}>open b</button>
      <button onClick={backNodeDetail}>terug</button>
      <button onClick={closeNodeDetail}>sluit</button>
    </>
  );
}

const shown = () => screen.getByRole('status').textContent;
const klik = (name: string) => act(async () => {
  fireEvent.click(screen.getByRole('button', { name }));
  await new Promise((resolve) => setTimeout(resolve, 50));
});

it('opens an old link to a node over the corpus, on the section it names', async () => {
  window.history.pushState(null, '', '/nodes/a?tab=tasks');
  render(
    <BrowserRouter>
      <NodeDetailProvider>
        <Routes>
          <Route path="/nodes/:id" element={<NodeRedirect />} />
          <Route path="*" element={null} />
        </Routes>
        <Shown />
      </NodeDetailProvider>
    </BrowserRouter>,
  );
  await waitFor(() => expect(shown()).toBe('/corpus a tasks state'));

  // A connected node, and back to the one it was opened from.
  await klik('open b');
  expect(shown()).toBe('/corpus b overview state');
  await klik('terug');
  expect(shown()).toBe('/corpus a tasks state');

  // Closed for good: nothing is left that opens it again on a reload.
  await klik('sluit');
  expect(shown()).toBe('/corpus');
});
