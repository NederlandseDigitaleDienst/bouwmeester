import type { ReactNode } from 'react';
import { useAfterPaint } from '@/hooks/useAfterPaint';

/** The lower part of a window, which comes once the top is on screen. */
export function AfterPaint({ children }: { children: ReactNode }) {
  return useAfterPaint() ? children : null;
}
