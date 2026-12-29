import { useEffect } from 'react';
import { useUIStore } from '@/store/ui';
import { ChatHeader } from './ChatHeader';
import { ChatMessageList } from './ChatMessageList';
import { ChatInput } from './ChatInput';

/**
 * The three parts of the assistant's nldd-page, in the split view's inspector
 * pane: a header and a composer that stay put, and the conversation, which the
 * page scrolls between them. Sizing and resizing (the drag handle,
 * the width clamp) belong to the split view, not to this component; see
 * AppLayout for the pane.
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
      <div slot="header"><ChatHeader /></div>
      <ChatMessageList />
      <div slot="footer"><ChatInput /></div>
    </>
  );
}
