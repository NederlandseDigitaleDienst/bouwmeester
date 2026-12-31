import { useUIStore } from '@/store/ui';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';

/**
 * Opens and closes the assistant, from the title bar.
 *
 * It was a button floating over the corner of every page, which the design
 * system has no component for, and on a phone it covered the row under it.
 */
export function ChatToggleButton({ slot }: { slot?: string }) {
  const { chatOpen, toggleChat } = useUIStore();

  return (
    <NlddIconButton
      slot={slot}
      icon="message-rectangle-text"
      accessibleLabel={chatOpen ? 'AI Assistent sluiten' : 'AI Assistent openen'}
      onClick={toggleChat}
    />
  );
}
