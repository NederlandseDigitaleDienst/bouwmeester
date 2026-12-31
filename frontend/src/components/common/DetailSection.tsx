import type { ReactNode } from 'react';

interface DetailSectionProps {
  title: string;
  /** Shown behind the title when there is something to count. */
  count?: number;
  action?: ReactNode;
  children: ReactNode;
}

/**
 * A titled block inside a detail view.
 *
 * The heading is a step above the field labels (`xs`, secondary) and a step
 * below the title of the view, so the three read as three levels. White space
 * separates the blocks; the parent sets it with its `gap`.
 */
export function DetailSection({ title, count, action, children }: DetailSectionProps) {
  return (
    <nldd-container gap="8">
      <nldd-container layout="row" gap="8" vertical-alignment="center">
        <nldd-container grow width="0">
          <nldd-title size="display-6" heading-level={3} text={count ? `${title} (${count})` : title} />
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
