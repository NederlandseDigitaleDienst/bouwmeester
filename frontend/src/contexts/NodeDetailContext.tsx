import { createContext, useCallback, useContext, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';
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
  openNode?: string;
  nodeTab?: string | null;
}

export function useNodeDetail() {
  return useContext(NodeDetailContext) ?? NOOP_NODE_DETAIL;
}

export function NodeDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open, arriveWith, back, close } = useDetailStack<OpenNode>();
  const location = useLocation();
  const navigate = useNavigate();
  const openNodeDetail = useCallback(
    (id: string, label?: string, tab?: NodeTab) => open({ id, label, tab }),
    [open],
  );

  // A link to a node (`/nodes/<id>`) lands on the corpus and brings the node along.
  const arriving = location.state as ArriveWithNode | null;
  useEffect(() => {
    if (arriving?.openNode) arriveWith({ id: arriving.openNode, tab: toNodeTab(arriving.nodeTab) });
    // Keyed on the path: the node is read once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  const atArrival = top?.depth === 0;
  const closeNodeDetail = useCallback(() => {
    close();
    // Closed is closed: coming back to this page later does not open it again.
    if (atArrival) navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  }, [close, atArrival, navigate, location.pathname, location.search]);
  const backNodeDetail = atArrival ? closeNodeDetail : back;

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
