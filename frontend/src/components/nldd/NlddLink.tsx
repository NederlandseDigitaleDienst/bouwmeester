/**
 * Router-aware wrappers around the nldd elements that navigate, plus the
 * list row that acts instead.
 *
 * The design system renders real `<a href>` elements, which is what we want:
 * middle-click and cmd-click keep working, and the address is shareable. But a
 * plain click would do a full page load, so these intercept it and hand the
 * navigation to react-router instead.
 *
 * Clicks are wired with addEventListener rather than an onClick prop because
 * the click originates inside the element's shadow root; React's delegated
 * handler does see it (click bubbles and is composed), but going through
 * useNlddEvent keeps every nldd event binding in this codebase consistent.
 */
import { useCallback, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIntent } from '@/hooks/useIntent';
import { askBeforeLeaving } from '@/utils/leaving';
import { orUndef, useNlddEvent } from './events';

/** True when the click asked for something other than plain navigation. */
export function isModifiedClick(event: MouseEvent): boolean {
  return (
    event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1
  );
}

interface NlddListItemLinkProps {
  to: string;
  current?: boolean;
  size?: 'sm' | 'md';
  /** Name of a row that shows no text of its own, such as an icon alone. */
  accessibleLabel?: string;
  children: ReactNode;
  /** Called after navigation, e.g. to close a sheet on mobile. */
  onNavigate?: () => void;
  /** Called when someone is about to go there, see `useIntent`. */
  onIntent?: () => void;
}

/**
 * An `nldd-list-item` that navigates through the router.
 *
 * Use inside `nldd-list type="navigation"`; `current` puts `aria-current="page"`
 * on the inner anchor.
 */
export function NlddListItemLink({
  to,
  current,
  size = 'md',
  accessibleLabel,
  children,
  onNavigate,
  onIntent,
}: NlddListItemLinkProps) {
  const ref = useRef<HTMLElement>(null);
  useIntent(ref, () => onIntent?.());
  const navigate = useNavigate();

  const onClick = useCallback(
    (event: Event) => {
      const mouse = event as MouseEvent;
      // Let the browser handle cmd/ctrl/shift-click and middle-click itself.
      if (isModifiedClick(mouse)) return;
      event.preventDefault();
      askBeforeLeaving(() => {
        navigate(to);
        onNavigate?.();
      });
    },
    [navigate, to, onNavigate],
  );

  useNlddEvent(ref, 'click', onClick);

  return (
    <nldd-list-item
      ref={ref}
      href={to}
      current={current ? true : undefined}
      size={size}
      accessible-label={accessibleLabel}
    >
      {children}
    </nldd-list-item>
  );
}

interface NlddListItemButtonProps {
  onClick: () => void;
  size?: 'sm' | 'md';
  /** Name of a row that shows no text of its own, such as an icon alone. */
  accessibleLabel?: string;
  disabled?: boolean;
  /**
   * The row opens and closes something; leave it out for a plain action. An
   * `nldd-icon-cell` with `disclosure` in the row turns along with it.
   */
  expanded?: boolean;
  selected?: boolean;
  children: ReactNode;
}

/**
 * An `nldd-list-item` that performs an action instead of navigating.
 *
 * The `button` attribute renders the row as a real `<button>`, which is valid
 * in every list type, including `navigation`.
 */
export function NlddListItemButton({ onClick, size = 'md', accessibleLabel, disabled, expanded, selected, children }: NlddListItemButtonProps) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', disabled ? undefined : onClick);
  return (
    <nldd-list-item
      ref={ref}
      button
      size={size}
      accessible-label={accessibleLabel}
      disabled={orUndef(disabled)}
      expandable={orUndef(expanded !== undefined)}
      expanded={orUndef(expanded)}
      selected={orUndef(selected)}
    >
      {children}
    </nldd-list-item>
  );
}

interface NlddActionTextProps {
  text: string;
  onClick: () => void;
  /** `xs` for small print; omit to inherit the surrounding size. */
  size?: 'xs' | 'sm' | 'md';
}

/**
 * Text that reads as a link but performs an in-page action: opening a panel,
 * expanding a section, switching a view. There is no URL behind it, so it is
 * a button; `size="inherit"` makes it stand in the text as text does.
 */
export function NlddActionText({ text, onClick, size }: NlddActionTextProps) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onClick);
  const knop = <nldd-button ref={ref} size="inherit" appearance="accent-transparent" text={text} />;
  return size ? <nldd-text size={size}><span>{knop}</span></nldd-text> : knop;
}
