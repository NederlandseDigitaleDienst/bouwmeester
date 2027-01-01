import { useState, useRef } from 'react';
import { RichTextEditor } from '@/components/common/RichTextEditor';
import { useChat } from '@/contexts/ChatContext';
import { useToast } from '@/contexts/ToastContext';
import { chatAttachmentPreviewUrl, isImageContentType, type ChatAttachment } from '@/api/chat';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { extractMentions } from '@/utils/mentions';

const ACCEPTED_TYPES = 'image/*,.pdf,.doc,.docx,.odt,.txt';

function PendingAttachment({ attachment, onRemove }: { attachment: ChatAttachment; onRemove: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'dismiss', onRemove);
  return (
    <nldd-attachment
      ref={ref}
      slot="attachments"
      dismissible
      text={attachment.bestandsnaam}
      {...(isImageContentType(attachment.content_type) ? { src: chatAttachmentPreviewUrl(attachment.id) } : {})}
    />
  );
}

/**
 * The field for a question. `nldd-message-composer` owns the frame, the send
 * button, Enter, and picking, dropping and pasting files; the editor in it
 * brings the @ and # lists.
 */
export function ChatInput() {
  const { sendMessage, isLoading, pendingAttachments, uploadingCount, addAttachment, removeAttachment } = useChat();
  const [value, setValue] = useState('');
  const ref = useRef<HTMLElement>(null);
  const phone = useIsPhone();
  const { showError } = useToast();

  useNlddEvent(ref, 'send', (event) => {
    // The composer empties itself on `send`. Canceled, the text stays when it
    // cannot go yet: an answer or an upload is still under way.
    event.preventDefault();
    if (isLoading || uploadingCount > 0) return;
    const extracted = extractMentions((event as CustomEvent<{ value: string }>).detail.value);
    const text = extracted.text.trim();
    if (!text && pendingAttachments.length === 0) return;
    const mentions = extracted.mentions.map(({ kind, id, label }) => ({ id, label, type: kind }));
    void sendMessage(text, mentions);
    setValue('');
  });

  useNlddEvent(ref, 'attach', (event) => {
    for (const file of (event as CustomEvent<{ files: File[] }>).detail.files) {
      addAttachment(file).catch((err: Error) => showError(err.message || 'Uploaden is niet gelukt.'));
    }
  });

  return (
    <nldd-message-composer
      ref={ref}
      slot="footer"
      accessible-label="Vraag aan de assistent"
      placeholder="Stel een vraag, @ persoon, # onderwerp"
      attachable
      accept={ACCEPTED_TYPES}
    >
      {pendingAttachments.map((att) => (
        <PendingAttachment key={att.id} attachment={att} onRemove={() => removeAttachment(att.id)} />
      ))}
      {uploadingCount > 0 && (
        <nldd-attachment slot="attachments" loading={orUndef(true)} text="Uploaden..." />
      )}
      {/* On a phone the focus would open the keyboard over the conversation. */}
      <RichTextEditor value={value} onChange={setValue} bare autoFocus={!phone} />
    </nldd-message-composer>
  );
}
