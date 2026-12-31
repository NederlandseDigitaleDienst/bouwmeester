import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useKeyboardOpen } from './useKeyboardOpen';

const resize = (width: number, height: number) =>
  act(() => {
    window.innerWidth = width;
    window.innerHeight = height;
    window.dispatchEvent(new Event('resize'));
  });

/** A field in a shadow root, as in every nldd-* form element. */
function focusField() {
  const host = document.createElement('div');
  const input = document.createElement('input');
  host.attachShadow({ mode: 'open' }).append(input);
  document.body.append(host);
  input.focus();
}

describe('useKeyboardOpen', () => {
  const { innerWidth, innerHeight } = window;
  beforeEach(() => {
    window.innerWidth = 411;
    window.innerHeight = 800;
  });
  afterEach(() => {
    document.body.replaceChildren();
    window.innerWidth = innerWidth;
    window.innerHeight = innerHeight;
  });

  it('is open while the window is lower and a field has the focus', () => {
    const { result } = renderHook(() => useKeyboardOpen());
    focusField();
    resize(411, 480);
    expect(result.current).toBe(true);
    // Closed with the back button, the focus stays in the field.
    resize(411, 800);
    expect(result.current).toBe(false);
  });

  it('ignores a lower window without a field, and the address bar', () => {
    const { result } = renderHook(() => useKeyboardOpen());
    resize(411, 480);
    expect(result.current).toBe(false);
    resize(411, 800);
    focusField();
    resize(411, 744);
    expect(result.current).toBe(false);
  });

  it('ignores a phone that is turned', () => {
    const { result } = renderHook(() => useKeyboardOpen());
    focusField();
    resize(800, 411);
    expect(result.current).toBe(false);
  });
});
