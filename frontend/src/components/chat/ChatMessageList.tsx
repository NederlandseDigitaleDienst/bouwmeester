import { useChat } from '@/contexts/ChatContext';
import { ChatMessageBubble } from './ChatMessageBubble';

/** The conversation. The list itself keeps the latest message in view. */
export function ChatMessageList() {
  const { messages, isLoading, stap } = useChat();

  if (messages.length === 0 && !isLoading) {
    return (
      <nldd-inline-dialog
        icon="sparkles"
        text="Welkom bij de Bouwmeester-assistent"
        supporting-text="Vraag naar alles wat in Bouwmeester staat, of laat iets aanmaken of wijzigen. De assistent ziet wat jij mag zien en wijzigt pas iets als jij het bevestigt."
      />
    );
  }

  return (
    <nldd-message-list accessible-label="Gesprek met de assistent" no-avatars>
      {messages.map((msg, i) => (
        <ChatMessageBubble key={i} message={msg} />
      ))}
      {isLoading && <nldd-message author="Assistent" ai busy busy-text={stap || 'Denkt na...'} />}
    </nldd-message-list>
  );
}
