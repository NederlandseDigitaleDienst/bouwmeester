import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useUIStore } from '@/store/ui';
import { clickNldd, renderWithProviders } from '@/test/utils';
import { ChatHeader } from './ChatHeader';

vi.mock('@/contexts/ChatContext', () => ({ useChat: () => ({ messages: [], clearConversation: vi.fn() }) }));

describe('ChatHeader', () => {
  beforeEach(() => useUIStore.setState({ chatOpen: true }));

  it('closes the assistant with a button in the toolbar', () => {
    renderWithProviders(<ChatHeader />);
    clickNldd(document.querySelector('nldd-icon-button[slot="toolbar"][icon="dismiss"]')!);
    expect(useUIStore.getState().chatOpen).toBe(false);
  });
});
