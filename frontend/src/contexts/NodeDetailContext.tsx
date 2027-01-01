import { createContext, useCallback, useContext, useMemo } from 'react';
import { DETAIL_KEYS, useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';
import { toNodeTab, type NodeTab } from '@/utils/nodeTabs';

interface OpenNode {
  id: string;
  label?: string;
  tab?: NodeTab;
}

interface NodeDetailContextValue {
  /** `parentLabel` names what it is opened from, for the way back. */
  openNodeDetail: (nodeId: string, parentLabel?: string, tab?: NodeTab) => void;
  nodeDetailId: string | null;
  nodeParentLabel: string | null;
  /** The section to open it on. */
  nodeStartTab: NodeTab;
  backNodeDetail: () => void;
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
  nodeStartTab: 'overview',
  backNodeDetail: () => {},
  closeNodeDetail: () => {},
  nodeEntries: [],
};

/** What `NodeRedirect` passes along in the navigation state. */
export interface ArriveWithNode {
  nodeTab?: string | null;
}

export function useNodeDetail() {
  return useContext(NodeDetailContext) ?? NOOP_NODE_DETAIL;
}

export function NodeDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open, back: backNodeDetail, close: closeNodeDetail } = useDetailStack<OpenNode>(
    DETAIL_KEYS.onderwerp,
    (id, state) => ({ id, tab: toNodeTab((state as ArriveWithNode | null)?.nodeTab) }),
  );
  const openNodeDetail = useCallback(
    (id: string, label?: string, tab?: NodeTab) => open({ id, label, tab }),
    [open],
  );

  const value = useMemo(
    () => ({
      openNodeDetail,
      nodeDetailId: top?.item.id ?? null,
      nodeParentLabel: top?.item.label ?? null,
      nodeStartTab: top?.item.tab ?? 'overview',
      backNodeDetail,
      closeNodeDetail,
      nodeEntries: stack,
    }),
    [openNodeDetail, top, backNodeDetail, closeNodeDetail, stack],
  );

  return <NodeDetailContext.Provider value={value}>{children}</NodeDetailContext.Provider>;
}
