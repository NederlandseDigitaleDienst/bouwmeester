import { useState } from 'react';

/**
 * The last value that was there. A sheet keeps showing it while it slides
 * away, instead of going blank the moment its subject is gone.
 */
export function useLastValue<T>(value: T | null | undefined): T | undefined {
  const [last, setLast] = useState<T | undefined>(value ?? undefined);
  if (value != null && value !== last) setLast(value);
  return value ?? last;
}
