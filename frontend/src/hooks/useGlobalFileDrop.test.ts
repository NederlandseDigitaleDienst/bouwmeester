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
});
