import { regels } from '@/utils/regels';
import { useCallback, useRef, useState } from 'react';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { MarkdownRenderer } from '@/components/common/MarkdownRenderer';
import { ImageLightbox } from '@/components/common/ImageLightbox';
import { ChatActionCard } from './ChatActionCard';
import { ChatPendingActionCard } from './ChatPendingActionCard';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useChat } from '@/contexts/ChatContext';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { chatAttachmentPreviewUrl, isImageContentType } from '@/api/chat';
import type { ChatMessage } from '@/api/chat';

interface ChatMessageBubbleProps {
  message: ChatMessage;
}

/**
 * Fix LLM output that uses "N.\n**Title**:" instead of proper markdown headings.
 * Converts patterns like "1.\n**Bestaanszekerheid**:" into "### 1. Bestaanszekerheid"
 */
function fixNumberedBoldHeadings(text: string): string {
  return text.replace(
    /^(\d+)\.\n\*\*(.+?)\*\*:?$/gm,
    (_match, num, title) => `### ${num}. ${title}`,
  );
}

export function ChatMessageBubble({ message }: ChatMessageBubbleProps) {
  const isUser = message.role === 'user';
  const { openNodeDetail } = useNodeDetail();
  const { openTaskDetail } = useTaskDetail();
  const { openLeadDetail } = useLeadDetail();
  const { confirmAll, isLoading } = useChat();
  const [lightboxSrc, setLightboxSrc] = useState<{ src: string; alt: string } | null>(null);

  const handleBmLink = useCallback(
    (type: 'node' | 'task' | 'lead', id: string) => {
      if (type === 'node') {
        openNodeDetail(id);
      } else if (type === 'task') {
        openTaskDetail(id);
      } else if (type === 'lead') {
        openLeadDetail(id);
      }
    },
    [openNodeDetail, openTaskDetail, openLeadDetail],
  );

  const attachments = message.attachments ?? [];
  // Access, publishing, sending and deleting are read and confirmed one by one.
  const together = message.pending_actions.filter((pa) => !pa.waarschuwing);

  return (
    <>
      <nldd-message author={isUser ? 'Jij' : 'Assistent'} outgoing={orUndef(isUser)} ai={orUndef(!isUser)}>
        {attachments.map((att) =>
          isImageContentType(att.content_type) ? (
            <Afbeelding
              key={att.id}
              src={chatAttachmentPreviewUrl(att.id)}
              naam={att.bestandsnaam}
              onOpen={() => setLightboxSrc({ src: chatAttachmentPreviewUrl(att.id), alt: att.bestandsnaam })}
            />
          ) : (
            <nldd-attachment key={att.id} slot="attachments" text={att.bestandsnaam} />
          ),
        )}

        {isUser ? (
          <nldd-rich-text spacing="tight">
            <p>{regels(message.content)}</p>
          </nldd-rich-text>
        ) : message.content ? (
          <MarkdownRenderer content={fixNumberedBoldHeadings(message.content)} compact onBmLink={handleBmLink} />
        ) : null}

        {/* Uitgevoerde acties, en acties die op bevestiging wachten. */}
        {message.actions.length > 0 && (
          <nldd-container slot="footer" gap="6">
            {message.actions.map((action, i) => (
              <ChatActionCard key={action.entity_id ?? `action-${i}`} action={action} />
            ))}
          </nldd-container>
        )}
        {message.pending_actions.length > 0 && (
          <nldd-container slot="footer" gap="6">
            {message.pending_actions.map((pa) => (
              <ChatPendingActionCard key={pa.action_id} pendingAction={pa} />
            ))}
            {together.length > 1 && (
              <NlddButton
                text={together.length === message.pending_actions.length
                  ? `Bevestig alle ${together.length}`
                  : `Bevestig de ${together.length} zonder waarschuwing`}
                variant="secondary"
                size="sm"
                disabled={isLoading}
                onClick={() => void confirmAll(together.map((pa) => pa.action_id))}
              />
            )}
          </nldd-container>
        )}
      </nldd-message>

      {/* Image lightbox */}
      {lightboxSrc && (
        <ImageLightbox
          src={lightboxSrc.src}
          alt={lightboxSrc.alt}
          onClose={() => setLightboxSrc(null)}
        />
      )}
    </>
  );
}

/** Een meegestuurde afbeelding; een klik toont hem groot in de app zelf. */
function Afbeelding({ src, naam, onOpen }: { src: string; naam: string; onOpen: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => {
    e.preventDefault();
    onOpen();
  });
  return <nldd-attachment ref={ref} slot="attachments" src={src} text={naam} href={src} />;
}
