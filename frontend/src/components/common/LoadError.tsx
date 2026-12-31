import { NlddButton } from '@/components/nldd/NlddButton';
import { EmptyState } from './EmptyState';

interface LoadErrorProps {
  /** What did not load, as the start of a sentence: "De opdrachten". */
  what: string;
  /** One thing ("De toegangslijst") instead of several. */
  singular?: boolean;
  onRetry: () => unknown;
}

/**
 * A request that failed, with a way to try again. An empty list says "there is
 * nothing", so a failed one must never look like it.
 */
export function LoadError({ what, singular, onRetry }: LoadErrorProps) {
  return (
    <EmptyState
      icon="exclamation-triangle"
      title={`${what} ${singular ? 'kon' : 'konden'} niet worden geladen`}
      action={<NlddButton text="Opnieuw proberen" onClick={() => void onRetry()} />}
    />
  );
}
