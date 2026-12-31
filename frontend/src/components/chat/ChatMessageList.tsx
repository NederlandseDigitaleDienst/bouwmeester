import { useEffect, useRef } from 'react';
import { useChat } from '@/contexts/ChatContext';
import { ChatMessageBubble } from './ChatMessageBubble';

export function ChatMessageList() {
  const { messages, isLoading } = useChat();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  return (
    <>
      <nldd-container gap="12" padding="16">
        {messages.length === 0 && (
          <nldd-inline-dialog
            text="Welkom bij de Bouwmeester-assistent"
            supporting-text="Stel een vraag over het beleidscorpus, maak nodes of taken aan, of zoek informatie."
          />
        )}

        {messages.length > 0 && (
          <nldd-message-list accessible-label="Gesprek met de assistent">
            {messages.map((msg, i) => (
              <ChatMessageBubble key={i} message={msg} />
            ))}
          </nldd-message-list>
        )}

        {isLoading && (
          <nldd-activity-indicator size="20" text="Aan het denken..." show-text timing="instant" />
        )}
      </nldd-container>

      <div ref={bottomRef} />
    </>
  );
}
