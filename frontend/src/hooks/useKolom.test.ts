import { afterEach, describe, expect, it, vi } from 'vitest';
import { useUIStore } from '@/store/ui';
import { guardLeaving } from '@/utils/leaving';
import { leaveKolom } from './useKolom';

let release = () => {};
afterEach(() => release());

describe('leaveKolom', () => {
  it('goes on at once when nothing is open, and takes the place back from the assistant', () => {
    useUIStore.getState().setChatOpen(true);
    const next = vi.fn();
    leaveKolom(next);
    expect(next).toHaveBeenCalledOnce();
    expect(useUIStore.getState().chatOpen).toBe(false);
  });

  it('leaves it to the open column when that has something to ask', () => {
    const ask = vi.fn();
    release = guardLeaving(ask);
    const next = vi.fn();
    leaveKolom(next);
    expect(next).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();
  });
});
