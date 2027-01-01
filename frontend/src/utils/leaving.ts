/** Asks whether text that is not saved may go, and goes on when it may. */
type Guard = (next: () => void) => void;

/** The windows that are open now, the last opened one last. */
const guards: { ask: Guard; id?: string | null }[] = [];

/** An open window says here how it asks, and the id of what it shows. Returns how to take that back. */
export function guardLeaving(ask: Guard, id?: string | null): () => void {
  const guard = { ask, id };
  guards.push(guard);
  return () => {
    const at = guards.lastIndexOf(guard);
    if (at >= 0) guards.splice(at, 1);
  };
}

/**
 * For a click that closes every window: goes on after each of them, from the
 * top one down, was asked about text that is not saved. At once when there is
 * nothing to lose. With an `id` only the window that shows that is asked: the
 * rest stays.
 */
export function askBeforeLeaving(next: () => void, id?: string): void {
  const todo = guards.filter((guard) => id === undefined || guard.id === id);
  const ask = () => {
    const guard = todo.pop();
    if (guard) guard.ask(ask);
    else next();
  };
  ask();
}
