import { useRef } from 'react';
import { useChat } from '@/contexts/ChatContext';
import { useUIStore } from '@/store/ui';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';

export function ChatHeader() {
  const { messages, clearConversation } = useChat();
  const setChatOpen = useUIStore((s) => s.setChatOpen);
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'dismiss', () => setChatOpen(false));

  return (
    <nldd-top-title-bar ref={ref} slot="header" text="Assistent" heading-level={2} dismiss-text="Sluiten">
      {messages.length > 0 && (
        <NlddIconButton slot="toolbar" icon="trash" accessibleLabel="Gesprek wissen" onClick={clearConversation} />
      )}
    </nldd-top-title-bar>
  );
}
