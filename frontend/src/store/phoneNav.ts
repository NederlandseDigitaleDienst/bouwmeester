import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Something that was opened, to get back to from "Meer". */
export interface RecentItem {
  to: string;
  text: string;
  /** What it is: "Initiatief", "Dossier". */
  kind: string;
  /** One thing can have several addresses, such as a tab of its window. */
  id?: string;
}

const MAX_RECENT = 5;

interface PhoneNavState {
  /** The paths someone put between Inbox and Meer, per person: a phone can be shared. */
  tabs: Record<string, string[]>;
  recent: Record<string, RecentItem[]>;
  setTabs: (personId: string, tabs: string[] | null) => void;
  addRecent: (personId: string, item: RecentItem) => void;
  /** On logout: names of files do not stay behind on the device. */
  clearRecent: () => void;
}

/** The phone navigation of this device. Order only ever changes by choice, never by use. */
export const usePhoneNavStore = create<PhoneNavState>()(
  persist(
    (set) => ({
      tabs: {},
      recent: {},
      setTabs: (personId, tabs) =>
        set((state) => {
          const { [personId]: _old, ...others } = state.tabs;
          return { tabs: tabs ? { ...others, [personId]: tabs } : others };
        }),
      addRecent: (personId, item) =>
        set((state) => ({
          recent: {
            ...state.recent,
            [personId]: [item, ...(state.recent[personId] ?? []).filter((r) => r.to !== item.to && (!item.id || r.id !== item.id))].slice(0, MAX_RECENT),
          },
        })),
      clearRecent: () => set({ recent: {} }),
    }),
    { name: 'phone-nav' },
  ),
);
