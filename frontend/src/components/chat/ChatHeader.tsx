import { useChat } from '@/contexts/ChatContext';
import { useUIStore } from '@/store/ui';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';

export function ChatHeader() {
  const { messages, clearConversation } = useChat();
  const setChatOpen = useUIStore((s) => s.setChatOpen);

  return (
    <nldd-top-title-bar slot="header" text="Assistent" heading-level={2}>
      {messages.length > 0 && (
        <NlddIconButton slot="toolbar" icon="trash" accessibleLabel="Gesprek wissen" onClick={clearConversation} />
      )}
      {/* Not `dismiss-text`: the split view hides that button while the
          inspector stands beside the page. */}
      <NlddIconButton slot="toolbar" icon="dismiss" accessibleLabel="Sluiten" onClick={() => setChatOpen(false)} />
    </nldd-top-title-bar>
  );
}
