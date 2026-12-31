import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { PendingAction } from '@/api/chat';
import { ChatMessageBubble } from './ChatMessageBubble';

const confirmAll = vi.fn();
vi.mock('@/contexts/ChatContext', () => ({ useChat: () => ({ confirmAll, confirmAction: vi.fn(), isLoading: false }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({ openNodeDetail: vi.fn() }) }));
vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({ openLeadDetail: vi.fn() }) }));

const card = (action_id: string, waarschuwing?: string): PendingAction => ({
  action_id, tool_name: 'x', arguments: {}, description: 'Taak toevoegen', waarschuwing,
});

function together(...pending_actions: PendingAction[]) {
  const { container } = render(
    <ChatMessageBubble message={{ role: 'assistant', content: '', actions: [], pending_actions }} />,
  );
  return [...container.querySelectorAll('nldd-button')].find((b) =>
    /alle|zonder/.test(b.getAttribute('text') ?? (b as unknown as { text?: string }).text ?? ''),
  );
}

describe('confirming several cards at once', () => {
  it('leaves out a card with a warning', () => {
    together(card('a'), card('b'), card('c', 'Dit verandert wie waar toegang toe heeft.'))!.dispatchEvent(new Event('click'));
    expect(confirmAll).toHaveBeenCalledWith(['a', 'b']);
  });

  it('is not offered when only one is without a warning', () => {
    expect(together(card('a'), card('b', 'Dit wordt meteen verstuurd.'))).toBeUndefined();
  });
});
