import { startTransition, useEffect, useState } from 'react';

/**
 * False until the screen has been drawn once, and true from then on. For the
 * heavy part of a window that is below what someone looks at first: the window
 * opens at once, and that part follows a moment later.
 */
export function useAfterPaint(skip = false): boolean {
  const [painted, setPainted] = useState(skip);
  useEffect(() => {
    if (painted) return;
    let timer: number | undefined;
    // The frame is drawn after its callbacks, so one task later it is there.
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setPainted(true)));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [painted]);
  return painted;
}
