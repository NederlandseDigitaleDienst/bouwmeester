import type { RefObject } from 'react';
import { NlddButton } from '@/components/nldd/NlddButton';

const EMOJIS = ['👍', '👎', '❤️', '😊', '😂', '🎉', '👀', '🤔', '✅', '🔥', '💯', '👏'];

interface EmojiPopoverProps {
  /** What a message names in `reaction-popover`. */
  id: string;
  ref: RefObject<HTMLElement | null>;
  onSelect: (emoji: string) => void;
}

/**
 * The emoji to react with, shared by all messages of a conversation.
 *
 * An `nldd-message` opens it at its own react button, through
 * `reaction-popover`. Without it a message offers its own six emoji, and half
 * of these would be gone.
 */
export function EmojiPopover({ id, ref, onSelect }: EmojiPopoverProps) {
  const pick = (emoji: string) => {
    onSelect(emoji);
    // The component's own hide(): it no-ops when already closed.
    (ref.current as { hide?: () => void } | null)?.hide?.();
  };

  return (
    <nldd-popover id={id} ref={ref} accessible-label="Kies een reactie" width="248px" placement="top-start">
      <nldd-container layout="grid" column-count={6} gap="4" padding="8" horizontal-alignment="center">
        {EMOJIS.map((emoji) => (
          <NlddButton
            key={emoji}
            variant="neutral-transparent"
            size="sm"
            text={emoji}
            onClick={() => pick(emoji)}
          />
        ))}
      </nldd-container>
    </nldd-popover>
  );
}
