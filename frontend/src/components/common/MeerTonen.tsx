import { useRef } from 'react';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useNearScreen } from '@/hooks/useNearScreen';

/** The end of a long list: how much of it is on screen, and a button for more. */
export function MeerTonen({
  zichtbaar,
  totaal,
  wat,
  loading,
  auto = false,
  onMeer,
}: {
  zichtbaar: number;
  /** Absent when the server only knows that there is more. */
  totaal?: number;
  /** What the list holds, in the plural. */
  wat: string;
  loading?: boolean;
  /** Adds the next part by itself, before the end of the list is on screen. */
  auto?: boolean;
  onMeer: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  // Again after every part: the end can still be near.
  useNearScreen(ref, onMeer, auto, zichtbaar);

  return (
    <nldd-container ref={ref} gap="8" horizontal-alignment="center">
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
