import { useState } from 'react';
import { useChat } from '@/contexts/ChatContext';
import { NlddButton } from '@/components/nldd/NlddButton';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import type { PendingAction } from '@/api/chat';

interface ChatPendingActionCardProps {
  pendingAction: PendingAction;
}

export function ChatPendingActionCard({ pendingAction }: ChatPendingActionCardProps) {
  const { confirmAction } = useChat();
  const [confirming, setConfirming] = useState(false);

  const handleConfirm = async (approved: boolean) => {
    setConfirming(true);
    await confirmAction(pendingAction.action_id, approved);
    setConfirming(false);
  };

  return (
    <nldd-card>
      <nldd-container gap="6" padding="12">
        {/* The words on this card come from the app and not from the language
            model, so it says what will really happen. */}
        {/* nldd-text, not nldd-text-cell: a cell belongs in a row, and in a stack
            its height collapses, which puts the buttons on top of the text. */}
        <nldd-text size="sm" weight="medium"><p>{pendingAction.description}</p></nldd-text>
        <DetailMetadataGrid
          items={(pendingAction.details ?? []).map((d) => ({ label: d.label, value: d.waarde, span: 2 }))}
        />
        {pendingAction.waarschuwing && (
          <nldd-text size="sm" color="warning"><p>{pendingAction.waarschuwing}</p></nldd-text>
        )}
        <nldd-container layout="row" gap="8">
          <NlddButton
            text="Bevestig"
            variant="primary"
            size="xs"
            loading={confirming}
            disabled={confirming}
            onClick={() => handleConfirm(true)}
          />
          <NlddButton
            text="Annuleer"
            variant="secondary"
            size="xs"
            disabled={confirming}
            onClick={() => handleConfirm(false)}
          />
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}
