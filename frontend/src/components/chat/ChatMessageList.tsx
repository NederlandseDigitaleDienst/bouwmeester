import { useChat } from '@/contexts/ChatContext';
import { ChatMessageBubble } from './ChatMessageBubble';

/** The conversation. The list itself keeps the latest message in view. */
export function ChatMessageList() {
  const { messages, isLoading } = useChat();

  if (messages.length === 0 && !isLoading) {
    return (
      <>
        <nldd-container padding="24">
          <nldd-inline-dialog
            icon="sparkles"
            text="Welkom bij de Bouwmeester-assistent"
            supporting-text="Stel een vraag over het beleidscorpus, maak nodes of taken aan, of zoek informatie."
          />
        </nldd-container>
        {/* Empty, but it is what takes the height, so the field stays at the bottom. */}
        <nldd-message-list accessible-label="Gesprek met de assistent" />
      </>
    );
  }

  return (
    <nldd-message-list accessible-label="Gesprek met de assistent" no-avatars>
      {messages.map((msg, i) => (
        <ChatMessageBubble key={i} message={msg} />
      ))}
      {isLoading && <nldd-message author="Assistent" ai busy busy-text="Aan het denken..." />}
    </nldd-message-list>
  );
}
