import type { ReactNode } from 'react';

interface DetailSectionProps {
  /** Left out where the heading already stands above it, as in `InstellingenBlok`. */
  title?: string;
  /** Shown behind the title when there is something to count. */
  count?: number;
  action?: ReactNode;
  /** On a page instead of in a window: the heading is a step larger. */
  onPage?: boolean;
  children: ReactNode;
}

/**
 * A titled block inside a detail view.
 *
 * The heading is a step above the field labels (`xs`, secondary) and a step
 * below the title of the view, so the three read as three levels. White space
 * separates the blocks; the parent sets it with its `gap`.
 */
export function DetailSection({ title, count, action, onPage = false, children }: DetailSectionProps) {
  // Without a title the button comes after what it adds to, and not above it on its own.
  if (!title) {
    return (
      <nldd-container gap="8">
        {children}
        {action && <nldd-container layout="row">{action}</nldd-container>}
      </nldd-container>
    );
  }
  return (
    <nldd-container gap="8">
      <nldd-container layout="row" gap="8" vertical-alignment="center">
        <nldd-container grow width="0">
          <nldd-title size={onPage ? 'display-5' : 'display-6'} heading-level={3} text={count ? `${title} (${count})` : title} />
        </nldd-container>
        {action && (
          <nldd-container width="fit-content" gap="4" horizontal-alignment="right">
            {action}
          </nldd-container>
        )}
      </nldd-container>
      {children}
    </nldd-container>
  );
}
