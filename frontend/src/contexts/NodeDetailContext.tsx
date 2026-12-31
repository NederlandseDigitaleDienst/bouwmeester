import { createContext, useCallback, useContext } from 'react';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';

interface NodeDetailContextValue {
  openNodeDetail: (nodeId: string, parentLabel?: string) => void;
  nodeDetailId: string | null;
  nodeParentLabel: string | null;
  closeNodeDetail: () => void;
  /** Every open one, with its history entry. */
  nodeEntries: DetailEntry<unknown>[];
}

const NodeDetailContext = createContext<NodeDetailContextValue | null>(null);

/** No-op fallback for read-only / public contexts (e.g. /c/:slug page) where
 *  the provider isn't mounted but a child component (RichTextDisplay) still
 *  calls the hook. Mention buttons become harmless click-throughs. */
const NOOP_NODE_DETAIL: NodeDetailContextValue = {
  openNodeDetail: () => {},
  nodeDetailId: null,
  nodeParentLabel: null,
  closeNodeDetail: () => {},
  nodeEntries: [],
};

export function useNodeDetail() {
  return useContext(NodeDetailContext) ?? NOOP_NODE_DETAIL;
}

export function NodeDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open, close: closeNodeDetail } = useDetailStack<{ id: string; label?: string }>();
  const openNodeDetail = useCallback((id: string, label?: string) => open({ id, label }), [open]);

  return (
    <NodeDetailContext.Provider
      value={{
        openNodeDetail,
        nodeDetailId: top?.item.id ?? null,
        nodeParentLabel: top?.item.label ?? null,
        closeNodeDetail,
        nodeEntries: stack,
      }}
    >
      {children}
    </NodeDetailContext.Provider>
  );
}
