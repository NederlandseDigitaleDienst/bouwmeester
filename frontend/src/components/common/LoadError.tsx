import { NlddButton } from '@/components/nldd/NlddButton';

interface LoadErrorProps {
  /** What did not load, as the start of the sentence: "De taken". */
  what: string;
  /** Plural by default ("De taken zijn niet geladen"). */
  singular?: boolean;
  onRetry: () => void;
}

/**
 * A request that failed, in the place of what it would have shown. An empty
 * state there would say there is nothing, while we do not know that.
 */
export function LoadError({ what, singular = false, onRetry }: LoadErrorProps) {
  return (
    <nldd-inline-dialog
      variant="alert"
      icon="exclamation-triangle"
      text={`${what} ${singular ? 'is' : 'zijn'} niet geladen`}
      supporting-text="Controleer je verbinding en probeer het opnieuw."
    >
      <NlddButton slot="actions" variant="secondary" onClick={onRetry} text="Opnieuw proberen" />
    </nldd-inline-dialog>
  );
}
