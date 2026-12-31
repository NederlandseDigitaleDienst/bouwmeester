import { useEffect } from 'react';
import { useUIStore } from '@/store/ui';
import { ChatHeader } from './ChatHeader';
import { ChatMessageList } from './ChatMessageList';
import { ChatInput } from './ChatInput';

/**
 * The content of the assistant's nldd-page, in the split view's inspector
 * pane: the title bar, and an nldd-messenger that fills the rest. Only the
 * messages scroll; the field stays at the bottom. Sizing and resizing belong
 * to the split view, not to this component; see AppLayout for the pane.
 */
export function ChatPanel() {
  const { chatOpen, setChatOpen } = useUIStore();

  // Close on Escape
  useEffect(() => {
    if (!chatOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChatOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [chatOpen, setChatOpen]);

  return (
    <>
      <ChatHeader />
      <nldd-messenger>
        <ChatMessageList />
        <ChatInput />
      </nldd-messenger>
    </>
  );
}
