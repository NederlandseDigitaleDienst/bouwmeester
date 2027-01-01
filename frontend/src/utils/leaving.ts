/** Asks whether text that is not saved may go, and goes on when it may. */
type Guard = (next: () => void) => void;

/** The windows that are open now, the last opened one last. */
const guards: Guard[] = [];

/** An open window says here how it asks. Returns how to take that back. */
export function guardLeaving(guard: Guard): () => void {
  guards.push(guard);
  return () => {
    const at = guards.lastIndexOf(guard);
    if (at >= 0) guards.splice(at, 1);
  };
}

/**
 * For a click that closes every window: goes on after each of them, from the
 * top one down, was asked about text that is not saved. At once when there is
 * nothing to lose.
 */
export function askBeforeLeaving(next: () => void): void {
  const todo = [...guards];
  const ask = () => {
    const guard = todo.pop();
    if (guard) guard(ask);
    else next();
  };
  ask();
}
