import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useGlobalFileDrop } from './useGlobalFileDrop';

const file = new File(['x'], 'nota.pdf', { type: 'application/pdf' });

function dropOn(target: Element) {
  for (const type of ['dragenter', 'drop']) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types: ['Files'], files: [file] } });
    target.dispatchEvent(event);
  }
}

describe('useGlobalFileDrop', () => {
  it('takes a file dropped anywhere on the page', () => {
    const onFiles = vi.fn();
    renderHook(() => useGlobalFileDrop({ onFiles }));
    dropOn(document.body);
    expect(onFiles).toHaveBeenCalledWith([file]);
  });

  it('leaves a file alone that a field already took', () => {
    const onFiles = vi.fn();
    renderHook(() => useGlobalFileDrop({ onFiles }));
    const field = document.createElement('div');
    field.addEventListener('drop', (e) => e.preventDefault());
    document.body.append(field);
    dropOn(field);
    expect(onFiles).not.toHaveBeenCalled();
    field.remove();
  });

  it('leaves a paste alone in the field of a web component', () => {
    const onFiles = vi.fn();
    renderHook(() => useGlobalFileDrop({ onFiles }));
    const host = document.createElement('div');
    const input = document.createElement('input');
    host.attachShadow({ mode: 'open' }).append(input);
    document.body.append(host);
    const paste = () => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.assign(event, { clipboardData: { items: [{ kind: 'file', getAsFile: () => file }] } });
      host.dispatchEvent(event);
    };
    input.focus();
    paste();
    expect(onFiles).not.toHaveBeenCalled();
    input.blur();
    paste();
    expect(onFiles).toHaveBeenCalledWith([file]);
    host.remove();
  });
});
