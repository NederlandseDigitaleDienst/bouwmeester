import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useInspectorSheet } from './useInspectorSheet';

/** A stand-in for the split view: a dialog in a shadow root and the flag. */
function splitView(autoHidden: boolean) {
  const el = document.createElement('div') as unknown as HTMLElement & {
    inspectorAutoHidden: boolean;
    showInspectorSheet: ReturnType<typeof vi.fn>;
  };
  const dialog = document.createElement('dialog');
  el.attachShadow({ mode: 'open' }).append(dialog);
  el.inspectorAutoHidden = autoHidden;
  el.showInspectorSheet = vi.fn(async () => dialog.setAttribute('open', ''));
  const setAutoHidden = (value: boolean) => {
    el.inspectorAutoHidden = value;
    el.toggleAttribute('inspector-auto-hidden', value);
  };
  return { el, dialog, setAutoHidden };
}

const render = async (el: HTMLElement, open: boolean, setOpen = vi.fn()) => {
  const ref = { current: el };
  await act(async () => {
    renderHook(() => useInspectorSheet(ref, open, setOpen));
  });
  return setOpen;
};

describe('useInspectorSheet', () => {
  it('opens the sheet where the inspector does not fit beside the page', async () => {
    const { el } = splitView(true);
    await render(el, true);
    expect(el.showInspectorSheet).toHaveBeenCalledOnce();
  });

  it('leaves the split view alone where it fits, or while closed', async () => {
    const wide = splitView(false);
    await render(wide.el, true);
    expect(wide.el.showInspectorSheet).not.toHaveBeenCalled();
    const closed = splitView(true);
    await render(closed.el, false);
    expect(closed.el.showInspectorSheet).not.toHaveBeenCalled();
  });

  it('reports a sheet that the user closed', async () => {
    const { el, dialog } = splitView(true);
    const setOpen = await render(el, true);
    dialog.dispatchEvent(new Event('close'));
    expect(setOpen).toHaveBeenCalledWith(false);
  });

  it('stays open when the sheet closes because the page became wide enough', async () => {
    const { el, dialog, setAutoHidden } = splitView(true);
    const setOpen = await render(el, true);
    setAutoHidden(false);
    dialog.dispatchEvent(new Event('close'));
    expect(setOpen).not.toHaveBeenCalled();
  });

  it('opens the sheet when the page becomes too narrow while open', async () => {
    const { el, setAutoHidden } = splitView(false);
    await render(el, true);
    await act(async () => setAutoHidden(true));
    expect(el.showInspectorSheet).toHaveBeenCalledOnce();
  });
});
