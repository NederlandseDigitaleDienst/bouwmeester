import { create } from 'zustand';
import type { NodeType } from '@/types';

/** What a page puts in the title bar on a phone; see usePhoneTitle. */
export interface PhoneTitle {
  title: string;
  back: { text: string; href: string } | null;
}

/** The one thing a page lets you add, in its title bar on a phone. */
export interface PhoneAction {
  text: string;
  onClick: () => void;
}

interface UIState {
  phoneAction: PhoneAction | null;
  setPhoneAction: (action: PhoneAction | null) => void;

  phoneTitle: PhoneTitle | null;
  setPhoneTitle: (title: PhoneTitle | null) => void;

  sidebarOpen: boolean;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;

  mobileSidebarOpen: boolean;
  toggleMobileSidebar: () => void;
  setMobileSidebarOpen: (open: boolean) => void;

  selectedNodeType: NodeType | undefined;
  setSelectedNodeType: (nodeType: NodeType | undefined) => void;

  graphFilters: {
    nodeTypes: NodeType[];
    depth: number;
  };
  setGraphFilters: (filters: Partial<UIState['graphFilters']>) => void;

  /** Organisatie shows all of government, not only where you work; the same in every view of it. */
  heleOverheid: boolean;
  setHeleOverheid: (all: boolean) => void;

  /** The split view, where a third column goes; see `useKolom`. */
  inspectorHost: HTMLElement | null;
  setInspectorHost: (host: HTMLElement | null) => void;

  chatOpen: boolean;
  toggleChat: () => void;
  setChatOpen: (open: boolean) => void;

  searchModalOpen: boolean;
  setSearchModalOpen: (open: boolean) => void;
}

export const useUIStore = create<UIState>((set) => ({
  phoneAction: null,
  setPhoneAction: (phoneAction) => set({ phoneAction }),

  phoneTitle: null,
  setPhoneTitle: (phoneTitle) => set({ phoneTitle }),

  sidebarOpen: true,
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  mobileSidebarOpen: false,
  toggleMobileSidebar: () => set((state) => ({ mobileSidebarOpen: !state.mobileSidebarOpen })),
  setMobileSidebarOpen: (open) => set({ mobileSidebarOpen: open }),

  selectedNodeType: undefined,
  setSelectedNodeType: (nodeType) => set({ selectedNodeType: nodeType }),

  graphFilters: {
    nodeTypes: [],
    depth: 2,
  },
  setGraphFilters: (filters) =>
    set((state) => ({
      graphFilters: { ...state.graphFilters, ...filters },
    })),

  heleOverheid: false,
  setHeleOverheid: (heleOverheid) => set({ heleOverheid }),

  inspectorHost: null,
  setInspectorHost: (inspectorHost) => set({ inspectorHost }),

  chatOpen: false,
  toggleChat: () => set((state) => ({ chatOpen: !state.chatOpen })),
  setChatOpen: (open) => set({ chatOpen: open }),

  searchModalOpen: false,
  setSearchModalOpen: (open) => set({ searchModalOpen: open }),
}));
