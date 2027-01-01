import { useState, useEffect } from 'react';
import { Modal } from '@/components/common/Modal';
import { RichTextEditor } from '@/components/common/RichTextEditor';
import { useSendMessage } from '@/hooks/useNotifications';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import type { Person } from '@/types';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';

interface SendMessageModalProps {
  open: boolean;
  onClose: () => void;
  recipient: Person;
}

/**
 * Uses the shared Modal rather than its own overlay.
 *
 * Modal is nldd-window, which brings the backdrop, the header and its close
 * button, the footer, the focus trap and the Escape handling. Rebuilding any of
 * that here would only lose the focus trap.
 */
export function SendMessageModal({ open, onClose, recipient }: SendMessageModalProps) {
  const [text, setText] = useState('');
  const { currentPerson } = useCurrentPerson();
  const sendMessage = useSendMessage();

  const isAgent = recipient.is_agent;
  const title = `${isAgent ? 'Prompt' : 'Bericht'} aan ${recipient.naam}`;

  useEffect(() => {
    if (!open) setText('');
  }, [open]);

  const { errors, check } = useFormCheck(
    {
      text: !text.trim() && (isAgent ? 'De prompt moet ingevuld zijn.' : 'Het bericht moet ingevuld zijn.'),
      sender: !currentPerson && 'Er moet eerst een persoon gekozen zijn.',
    },
    open,
  );

  function handleSend() {
    if (!check() || !currentPerson) return;
    sendMessage.mutate(
      {
        person_id: recipient.id,
        sender_id: currentPerson.id,
        message: text.trim(),
      },
      {
        onSuccess: () => {
          setText('');
          onClose();
        },
      },
    );
  }

  return (
    <Modal
      form
      dismissText="Annuleer"
      open={open}
      onClose={onClose}
      title={title}
      size="lg"
      footer={
        <nldd-container layout="row" gap="12" vertical-alignment="center" width="full">
          {/* grow width="0" rather than the container default of full:
              that default takes a hard 100% of the row and squeezes the
              buttons beside it below their own labels. */}
          <nldd-container grow width="0">
            <nldd-text size="xs" color={errors.sender ? 'critical' : 'secondary'}>
              <p>{currentPerson ? `Van: ${currentPerson.naam}` : 'Kies eerst een persoon'}</p>
            </nldd-text>
          </nldd-container>
          <nldd-container layout="row" gap="12">
            <NlddButton
              variant="primary"
              onClick={handleSend}
              loading={sendMessage.isPending}
              text="Verstuur"
            />
          </nldd-container>
        </nldd-container>
      }
    >
      <nldd-container gap="8">
      <RichTextEditor
        value={text}
        onChange={setText}
        placeholder={
          isAgent
            ? 'Typ je prompt... Gebruik @ voor personen, # voor onderwerpen'
            : 'Typ je bericht... Gebruik @ voor personen, # voor onderwerpen'
        }
        rows={8}
        autoFocus
        invalid={!!errors.text}
      />
      {errors.text && <nldd-text size="sm" color="critical" role="alert"><p>{errors.text}</p></nldd-text>}
      </nldd-container>
    </Modal>
  );
}
