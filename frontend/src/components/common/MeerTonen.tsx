import { NlddButton } from '@/components/nldd/NlddButton';

/** The end of a long list: how much of it is on screen, and a button for more. */
export function MeerTonen({
  zichtbaar,
  totaal,
  wat,
  loading,
  onMeer,
}: {
  zichtbaar: number;
  /** Absent when the server only knows that there is more. */
  totaal?: number;
  /** What the list holds, in the plural. */
  wat: string;
  loading?: boolean;
  onMeer: () => void;
}) {
  return (
    <nldd-container gap="8" horizontal-alignment="center">
      <nldd-text size="xs" color="secondary">
        <p>{totaal === undefined ? `De eerste ${zichtbaar} ${wat}` : `${zichtbaar} van ${totaal} ${wat}`}</p>
      </nldd-text>
      <NlddButton
        variant="secondary"
        size="sm"
        text="Meer tonen"
        accessibleLabel={`Meer ${wat} tonen`}
        loading={loading}
        disabled={loading}
        onClick={onMeer}
      />
    </nldd-container>
  );
}
