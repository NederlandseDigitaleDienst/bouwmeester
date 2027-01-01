import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  sendChatMessage,
  confirmChatAction,
  continueChat,
  uploadChatAttachment,
  getChatHistory,
  type ChatAttachment,
  type ChatMessage,
  type ChatMention,
  type ChatContext as ChatContextType,
} from '@/api/chat';

interface ChatContextValue {
  conversationId: string | null;
  messages: ChatMessage[];
  isLoading: boolean;
  /** What the assistant is doing while it works on an answer. */
  stap: string;
  available: boolean;
  pendingAttachments: ChatAttachment[];
  uploadingCount: number;
  sendMessage: (text: string, mentions?: ChatMention[]) => Promise<void>;
  confirmAction: (actionId: string, approved: boolean) => Promise<void>;
  /** Confirm several cards, one after the other. */
  confirmAll: (actionIds: string[]) => Promise<void>;
  clearConversation: () => void;
  addAttachment: (file: File) => Promise<void>;
  removeAttachment: (id: string) => void;
}

const ChatCtx = createContext<ChatContextValue | null>(null);

const STORAGE_KEY = 'bm_chat_conversation_id';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getStoredConversationId(): string | null {
  try {
    const id = sessionStorage.getItem(STORAGE_KEY);
    return id && UUID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

function setStoredConversationId(id: string | null): void {
  try {
    if (id) {
      sessionStorage.setItem(STORAGE_KEY, id);
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // sessionStorage unavailable
  }
}

/**
 * What the screen has loaded, for "wat vind je hiervan?": the keys of the
 * queries in use hold the ids of the open windows and the filters.
 */
function queriesOnScreen(queryClient: QueryClient): string[] {
  return queryClient
    .getQueryCache()
    .findAll({ type: 'active' })
    .map((q) => JSON.stringify(q.queryKey))
    .filter((key) => key.length <= 300)
    // The last ones first: those belong to the window opened last.
    .reverse()
    .slice(0, 60);
}

const errorMessage = (content: string): ChatMessage => ({ role: 'assistant', content, actions: [], pending_actions: [] });

export function ChatProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const { nodeDetailId } = useNodeDetail();
  const [conversationId, setConversationId] = useState<string | null>(getStoredConversationId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [stap, setStap] = useState('');
  const [available, setAvailable] = useState(true);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);

  // Load chat history from server when conversationId exists but messages
  // are empty (e.g. after a page refresh).
  // Counts up when the conversation is cleared. An answer that was still under
  // way belongs to the old one and must not bring it back.
  const generationRef = useRef(0);

  /**
   * Show a message, and ask for the rest as long as it is not done. Each
   * request takes a few seconds, so long work does not run into a timeout.
   */
  const followUp = useCallback(async (id: string, first: ChatMessage, generation: number) => {
    let message = first;
    for (;;) {
      if (generation !== generationRef.current) return;
      if (message.content || message.actions.length > 0) {
        const shown = message;
        setMessages((prev) => [...prev, shown]);
      }
      if (!message.verder) return;
      setStap(message.stap ?? '');
      message = (await continueChat(id)).message;
    }
  }, []);

  const historyLoadedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!conversationId || messages.length > 0) return;
    if (historyLoadedRef.current === conversationId) return;
    historyLoadedRef.current = conversationId;

    let cancelled = false;
    setIsLoading(true);
    getChatHistory(conversationId)
      .then((resp) => {
        if (cancelled) return;
        setMessages(resp.messages);
        if (!resp.bezig) return;
        const generation = generationRef.current;
        const rest: ChatMessage = { role: 'assistant', content: '', actions: [], pending_actions: [], verder: true };
        // Setting the messages ends this effect, so the end is up to us.
        return followUp(conversationId, rest, generation)
          .catch(() => setMessages((prev) => [...prev, errorMessage('Er ging iets mis. Stel je vraag nog eens.')]))
          .finally(() => {
            if (generation !== generationRef.current) return;
            setIsLoading(false);
            setStap('');
          });
      })
      .catch(() => {
        if (cancelled) return;
        // Stale conversation — clear it
        setConversationId(null);
        setStoredConversationId(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [conversationId, messages.length, followUp]);

  const getContext = useCallback((): ChatContextType => {
    const path = location.pathname;
    const ctx: ChatContextType = { page: path + location.search, scherm: queriesOnScreen(queryClient) };

    // The node in the open window.
    if (nodeDetailId) ctx.node_id = nodeDetailId;

    // Extract lead context from /leads/:id paths
    const leadMatch = path.match(/^\/leads\/([a-f0-9-]+)/i);
    if (leadMatch) {
      ctx.lead_id = leadMatch[1];
    }

    return ctx;
  }, [location.pathname, location.search, queryClient, nodeDetailId]);

  const addAttachment = useCallback(async (file: File) => {
    setUploadingCount((c) => c + 1);
    try {
      const attachment = await uploadChatAttachment(file);
      setPendingAttachments((prev) => [...prev, attachment]);
    } catch (err) {
      console.error('Upload failed:', err);
      throw err;
    } finally {
      setUploadingCount((c) => c - 1);
    }
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const sendMessage = useCallback(async (text: string, mentions?: ChatMention[]) => {
    const attachmentIds = pendingAttachments.map((a) => a.id);
    const generation = generationRef.current;
    const userMsg: ChatMessage = {
      role: 'user',
      content: text,
      actions: [],
      pending_actions: [],
      attachments: pendingAttachments.length > 0 ? [...pendingAttachments] : undefined,
    };
    setMessages((prev) => [...prev, userMsg]);
    setPendingAttachments([]);
    setIsLoading(true);

    try {
      const ctx = getContext();
      if (mentions?.length) {
        ctx.mentions = mentions;
      }
      const response = await sendChatMessage({
        message: text,
        conversation_id: conversationId ?? undefined,
        context: ctx,
        attachment_ids: attachmentIds.length > 0 ? attachmentIds : undefined,
      });

      if (generation !== generationRef.current) return;
      setConversationId(response.conversation_id);
      setStoredConversationId(response.conversation_id);
      setAvailable(response.available);
      await followUp(response.conversation_id, response.message, generation);
    } catch {
      if (generation !== generationRef.current) return;
      setMessages((prev) => [...prev, errorMessage('Er ging iets mis. Stel je vraag nog eens.')]);
    } finally {
      if (generation === generationRef.current) {
        setIsLoading(false);
        setStap('');
      }
    }
  }, [conversationId, followUp, getContext, pendingAttachments]);

  const confirmAction = useCallback(async (actionId: string, approved: boolean) => {
    if (!conversationId) return;
    const generation = generationRef.current;
    setIsLoading(true);

    try {
      const response = await confirmChatAction({
        conversation_id: conversationId,
        action_id: actionId,
        approved,
      });

      if (generation !== generationRef.current) return;
      setMessages((prev) =>
        prev.map((msg) => ({
          ...msg,
          pending_actions: msg.pending_actions.filter((pa) => pa.action_id !== actionId),
        })),
      );
      // The assistant can change anything, so everything on screen may be old.
      if (approved) void queryClient.invalidateQueries();
      await followUp(conversationId, response.message, generation);
    } catch {
      if (generation !== generationRef.current) return;
      setMessages((prev) => [...prev, errorMessage('Dat is niet gelukt. Kijk of de wijziging er al staat en probeer het anders opnieuw.')]);
    } finally {
      if (generation === generationRef.current) {
        setIsLoading(false);
        setStap('');
      }
    }
  }, [conversationId, followUp, queryClient]);

  const confirmAll = useCallback(async (actionIds: string[]) => {
    const generation = generationRef.current;
    for (const id of actionIds) {
      if (generation !== generationRef.current) return;
      await confirmAction(id, true);
    }
  }, [confirmAction]);

  const clearConversation = useCallback(() => {
    generationRef.current += 1;
    setIsLoading(false);
    setStap('');
    setConversationId(null);
    setMessages([]);
    setStoredConversationId(null);
    setAvailable(true);
    setPendingAttachments([]);
  }, []);

  const value = useMemo(
    () => ({
      conversationId,
      messages,
      isLoading,
      stap,
      available,
      pendingAttachments,
      uploadingCount,
      sendMessage,
      confirmAction,
      confirmAll,
      clearConversation,
      addAttachment,
      removeAttachment,
    }),
    [
      conversationId,
      messages,
      isLoading,
      stap,
      available,
      pendingAttachments,
      uploadingCount,
      sendMessage,
      confirmAction,
      confirmAll,
      clearConversation,
      addAttachment,
      removeAttachment,
    ],
  );

  return <ChatCtx.Provider value={value}>{children}</ChatCtx.Provider>;
}

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatCtx);
  if (!ctx) throw new Error('useChat must be used within ChatProvider');
  return ctx;
}
