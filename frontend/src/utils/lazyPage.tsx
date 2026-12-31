import { lazy, type ComponentType } from 'react';
import { LoadError } from '@/components/common/LoadError';

const loaders: (() => Promise<unknown>)[] = [];

/**
 * A page that arrives as a file of its own. After a deploy the old files are
 * gone from the server, so a tab that was open can ask for one that no longer
 * exists. Loading the app again gets the new version; that is a button, because
 * it would throw away what someone is typing in the assistant.
 */
export function lazyPage(load: () => Promise<ComponentType>) {
  loaders.push(load);
  return lazy(() =>
    load().then<{ default: ComponentType }, { default: ComponentType }>(
      (page) => ({ default: page }),
      () => ({ default: () => <LoadError what="Deze pagina" singular onRetry={() => window.location.reload()} /> }),
    ),
  );
}

const whenIdle = (run: () => void) =>
  // Safari has no requestIdleCallback.
  typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(run, { timeout: 5000 }) : setTimeout(run, 500);

/**
 * Fetch the other pages one at a time while nothing else is going on, so going
 * to one does not wait. `first` goes before them.
 */
export function preloadPages(first: () => Promise<unknown>) {
  const rest = [first, ...loaders];
  const next = () => {
    const load = rest.shift();
    // One that fails is tried again when someone goes there.
    if (load) void load().catch(() => undefined).then(() => whenIdle(next));
  };
  const start = window.setTimeout(() => whenIdle(next), 2000);
  return () => window.clearTimeout(start);
}
