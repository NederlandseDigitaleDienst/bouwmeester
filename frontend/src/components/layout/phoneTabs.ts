import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePhoneNavStore } from '@/store/phoneNav';
import { useNavItems, type NavItem } from './navItems';

/** Between Inbox and Meer. Five tabs in all: more get too narrow to tap. */
export const OWN_TABS = 3;

/** What everyone starts with. Whoever may not see one gets the next in line, so the bar keeps its five. */
const DEFAULT_ORDER = ['/tasks', '/corpus', '/initiatieven', '/organisatie', '/opdrachten', '/docs'];

export const MEER_PATH = '/meer';
const MEER: NavItem = { to: MEER_PATH, icon: 'square-grid-2x2', label: 'Meer', group: 'kennis' };

/** The chosen paths this person may see, filled up with the default ones. */
export function pickTabs(items: NavItem[], own: string[] = []): NavItem[] {
  const picked: NavItem[] = [];
  for (const to of [...own, ...DEFAULT_ORDER]) {
    const item = items.find((i) => i.to === to);
    if (item && !picked.includes(item)) picked.push(item);
  }
  return picked.slice(0, OWN_TABS);
}

/** Puts `to` in a slot. If it is in another one already, the two change places. */
export function replaceTab(tabs: string[], slot: number, to: string): string[] {
  const from = tabs.indexOf(to);
  return tabs.map((tab, i) => (i === slot ? to : i === from ? tabs[slot] : tab));
}

export interface PhoneTabs {
  /** Inbox, the three of your own, Meer. */
  tabs: NavItem[];
  /** The three in the middle. */
  own: NavItem[];
  /** What may go in the middle. */
  choices: NavItem[];
  /** The places behind Meer. Search is not one of them: it is in the title bar everywhere. */
  rest: NavItem[];
  bottom: NavItem[];
}

export function usePhoneTabs(): PhoneTabs {
  const { navItems, bottomNavItems } = useNavItems();
  const { currentPersonId } = useCurrentPerson();
  const chosen = usePhoneNavStore((s) => (currentPersonId ? s.tabs[currentPersonId] : undefined));
  const inbox = navItems.filter((item) => item.to === '/');
  const choices = navItems.filter((item) => item.to !== '/' && item.to !== '/search');
  const own = pickTabs(choices, chosen);
  return {
    tabs: [...inbox, ...own, MEER],
    own,
    choices,
    rest: choices.filter((item) => !own.includes(item)),
    bottom: bottomNavItems,
  };
}

/** Pages whose path does not start with that of the place they belong to. */
const PARENTS: Record<string, string> = { '/nodes': '/corpus', '/leads': '/initiatieven', '/share-target': '/initiatieven', '/people': '/organisatie' };

/** The tab a page belongs to: its own, or Meer for every place without one. */
export function currentTab(pathname: string, tabs: NavItem[]): string {
  if (pathname === '/') return '/';
  const base = `/${pathname.split('/')[1]}`;
  const place = PARENTS[base] ?? base;
  return tabs.find((tab) => tab.to === place)?.to ?? MEER_PATH;
}
