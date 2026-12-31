import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useFormCheck } from './useFormCheck';

const frame = () => act(() => new Promise<void>((klaar) => requestAnimationFrame(() => klaar())));

describe('useFormCheck', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('says what is missing only after an attempt, and stops once it is there', () => {
    const { result, rerender } = renderHook(({ titel }) => useFormCheck({ titel: !titel && 'Mist.' }), {
      initialProps: { titel: '' },
    });
    expect(result.current.errors).toEqual({});
    act(() => expect(result.current.check()).toBe(false));
    expect(result.current.errors).toEqual({ titel: 'Mist.' });
    rerender({ titel: 'Ja' });
    expect(result.current.errors).toEqual({});
    act(() => expect(result.current.check()).toBe(true));
  });

  it('starts clean when its window opens again', () => {
    const { result, rerender } = renderHook(({ open }) => useFormCheck({ titel: 'Mist.' }, open), {
      initialProps: { open: true },
    });
    act(() => void result.current.check());
    expect(result.current.errors.titel).toBe('Mist.');
    rerender({ open: false });
    rerender({ open: true });
    expect(result.current.errors).toEqual({});
  });

  it('moves the focus to the first wrong field of the window on top', async () => {
    document.body.innerHTML =
      '<nldd-page><input id="onder" invalid></nldd-page>' +
      '<nldd-page><input id="goed"><input id="eerste" invalid><input id="tweede" invalid></nldd-page>';
    const { result } = renderHook(() => useFormCheck({ titel: 'Mist.' }));
    act(() => void result.current.check());
    await frame();
    expect(document.activeElement?.id).toBe('eerste');
  });
});
