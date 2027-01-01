import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePhoneNavStore } from '@/store/phoneNav';
import { placeOf } from '@/utils/navigation';
import { HELP_PATH, useNavItems, type NavItem } from './navItems';

/** Between Inbox and Meer. Five tabs in all: more get too narrow to tap. */
const OWN_TABS = 3;

/** What everyone starts with. Whoever may not see one gets the next in line, so the bar keeps its five. */
const DEFAULT_ORDER = ['/tasks', '/initiatieven', '/corpus', '/organisatie', '/opdrachten', HELP_PATH];

export const MEER_PATH = '/meer';
const MEER: NavItem = { to: MEER_PATH, icon: 'square-grid-2x2', label: 'Meer', group: 'overig' };

/** The chosen paths this person may see, filled up with the default ones. */
export function pickTabs(items: NavItem[], own: string[] = []): NavItem[] {
  const picked: NavItem[] = [];
  for (const to of [...own, ...DEFAULT_ORDER]) {
    // Someone may have chosen a page that is now part of another place.
    const item = items.find((i) => i.to === placeOf(to));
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
  /** The places behind Meer. */
  rest: NavItem[];
  bottom: NavItem[];
}

export function usePhoneTabs(): PhoneTabs {
  const { navItems, bottomNavItems } = useNavItems();
  const { currentPersonId } = useCurrentPerson();
  const chosen = usePhoneNavStore((s) => (currentPersonId ? s.tabs[currentPersonId] : undefined));
  const inbox = navItems.filter((item) => item.to === '/');
  // The manual stands with the settings, and may still be one of your own.
  const choices = [...navItems.filter((item) => item.to !== '/'), ...bottomNavItems.filter((item) => item.to === HELP_PATH)];
  const own = pickTabs(choices, chosen);
  return {
    tabs: [...inbox, ...own, MEER],
    own,
    choices,
    rest: navItems.filter((item) => item.to !== '/' && !own.includes(item)),
    bottom: bottomNavItems.filter((item) => !own.includes(item)),
  };
}

/** The tab a page belongs to: its own, or Meer for every place without one. */
export function currentTab(pathname: string, tabs: NavItem[]): string {
  if (pathname === '/') return '/';
  const place = placeOf(pathname);
  return tabs.find((tab) => tab.to === place)?.to ?? MEER_PATH;
}
