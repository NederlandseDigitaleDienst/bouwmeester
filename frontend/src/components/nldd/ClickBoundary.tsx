import { useRef, type HTMLAttributes } from 'react';
import { useNlddEvent } from './events';

type Props = HTMLAttributes<HTMLElement> & Record<string, unknown>;

/**
 * An `nldd-container` whose clicks stop here: for controls in a `Card` that
 * itself reacts to a click. Not `onClickCapture` with `stopPropagation`: React
 * listens at the root, so that stops the click before it reaches the control.
 */
export function ClickBoundary({ children, ...props }: Props) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (event) => event.stopPropagation());
  return <nldd-container ref={ref} {...props}>{children}</nldd-container>;
}
