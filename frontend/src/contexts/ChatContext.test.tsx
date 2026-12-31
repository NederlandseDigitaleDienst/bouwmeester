import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as api from '@/api/chat';
import { ChatProvider, useChat } from './ChatContext';

vi.mock('@/api/chat');

const answer = (over: Partial<api.ChatMessage>): api.ChatMessage => ({
  role: 'assistant',
  content: '',
  actions: [],
  pending_actions: [],
  ...over,
});
const response = (message: api.ChatMessage) => ({ conversation_id: 'c1', message, available: true });

function setup() {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/tasks?toon=team']}>
        <ChatProvider>{children}</ChatProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return renderHook(
    () => {
      useQuery({ queryKey: ['tasks', 'detail', 't1'], queryFn: () => 1 });
      return useChat();
    },
    { wrapper },
  );
}

describe('ChatProvider', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sessionStorage.clear();
  });

  it('asks for the rest until the answer is there', async () => {
    vi.mocked(api.sendChatMessage).mockResolvedValue(response(answer({ verder: true, stap: 'Kijkt bij leads...' })));
    let finish = (_: api.ChatResponse) => {};
    vi.mocked(api.continueChat)
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(response(answer({ content: 'Drie leads.' })));

    const { result } = setup();
    act(() => void result.current.sendMessage('Hoeveel leads?'));
    await waitFor(() => expect(result.current.stap).toBe('Kijkt bij leads...'));
    expect(result.current.isLoading).toBe(true);
    expect(result.current.messages).toHaveLength(1);

    await act(async () => finish(response(answer({ verder: true, stap: 'Denkt na...' }))));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages.map((m) => m.content)).toEqual(['Hoeveel leads?', 'Drie leads.']);
    expect(result.current.stap).toBe('');
  });

  it('tells which page, filters and windows are open', async () => {
    vi.mocked(api.sendChatMessage).mockResolvedValue(response(answer({ content: 'Ja' })));
    const { result } = setup();
    await act(() => result.current.sendMessage('Wat is dit?'));
    const context = vi.mocked(api.sendChatMessage).mock.calls[0][0].context;
    expect(context?.page).toBe('/tasks?toon=team');
    expect(context?.scherm).toEqual(['["tasks","detail","t1"]']);
  });

  it('confirms every card and shows what came of it', async () => {
    const card = (id: string) => ({ action_id: id, tool_name: 'delete_node', arguments: {}, description: 'Node verwijderen' });
    vi.mocked(api.sendChatMessage).mockResolvedValue(
      response(answer({ content: 'Dit staat klaar', pending_actions: [card('a'), card('b')] })),
    );
    vi.mocked(api.confirmChatAction).mockImplementation(async ({ action_id }) => ({
      success: true,
      message: answer({ content: `${action_id} gedaan` }),
    }));
    const { result } = setup();
    await act(() => result.current.sendMessage('Ruim op'));
    await act(() => result.current.confirmAll(['a', 'b']));
    expect(vi.mocked(api.confirmChatAction).mock.calls.map(([r]) => r.action_id)).toEqual(['a', 'b']);
    expect(result.current.messages.flatMap((m) => m.pending_actions)).toEqual([]);
    expect(result.current.messages.map((m) => m.content).slice(-2)).toEqual(['a gedaan', 'b gedaan']);
  });
});
