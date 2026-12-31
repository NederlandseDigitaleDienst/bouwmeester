import { useCallback, useEffect, useRef } from 'react';
import { useInRouterContext, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { currentDepth, detailDepth, openForms } from '@/hooks/useDetailStack';

interface FormStepProps {
  open: boolean;
  /** The back button was pressed. Returns whether the form stays open. */
  onBack: () => boolean;
}

/**
 * Gives an open form its own history entry, so the back button reaches the
 * form first and not the page under it. Renders nothing: a component, so a
 * window outside the router (a test, the start screen) can do without.
 */
export function FormStep(props: FormStepProps) {
  return useInRouterContext() ? <Step {...props} /> : null;
}

function Step({ open, onBack }: FormStepProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const step = useRef<{ depth: number; path: string } | null>(null);
  const now = useRef({ location, navigate, onBack });
  useEffect(() => {
    now.current = { location, navigate, onBack };
  });

  const push = useCallback(() => {
    const { location: at, navigate: go } = now.current;
    const entry = { depth: Math.max(detailDepth(at.state), currentDepth()) + 1, path: at.pathname };
    step.current = entry;
    openForms.add(entry);
    go(
      { pathname: at.pathname, search: at.search, hash: at.hash },
      { state: { ...(at.state as object | null), detailDepth: entry.depth } },
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(push);
    return () => {
      clearTimeout(timer);
      const entry = step.current;
      if (!entry) return;
      step.current = null;
      openForms.delete(entry);
      // Afterwards, because saving often goes on to another page or detail.
      setTimeout(() => {
        if (currentDepth() === entry.depth && window.location.pathname === entry.path) now.current.navigate(-1);
      });
    };
  }, [open, push]);

  const depth = detailDepth(location.state);
  useEffect(() => {
    const entry = step.current;
    if (!entry || navigationType !== 'POP' || location.pathname !== entry.path || depth >= entry.depth) return;
    openForms.delete(entry);
    step.current = null;
    // A form that stays open needs its entry again for the next time.
    if (now.current.onBack()) push();
    // Once per entry someone arrives at.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  return null;
}
