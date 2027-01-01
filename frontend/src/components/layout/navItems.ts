import { useMemo } from 'react';
import { useAdminAccess } from '@/hooks/useAdminAccess';
import { usePermissions } from '@/hooks/usePermissions';
import { useOrganisatieWeergaven } from '@/hooks/useOrganisatieWeergaven';

export type NavGroup = 'werk' | 'beleid' | 'overig';

/** The heading above each group, in the sidebar and on the page Meer. */
export const NAV_GROUP_LABELS: Record<NavGroup, string> = {
  werk: 'Jouw werk',
  beleid: 'Beleid en organisatie',
  overig: 'Hulp en instellingen',
};

export interface NavItem {
  to: string;
  /** An nldd-icon name; the cells take a name, not an <Icon> element. */
  icon: string;
  label: string;
  permission?: string;
  /** Items are drawn per group, each under its own heading. */
  group: NavGroup;
}

export const HELP_PATH = '/docs';

/** The places this person may go to, for the sidebar and for the phone navigation. Search is in the title bar on every page. */
export function useNavItems(): { navItems: NavItem[]; bottomNavItems: NavItem[] } {
  const { hasPermission } = usePermissions();
  const mayOpenAdmin = useAdminAccess();
  const { weergaven } = useOrganisatieWeergaven();
  const heeftOrganisatie = weergaven.length > 0;

  const navItems = useMemo(() => {
    const items: NavItem[] = [
      { to: '/', icon: 'inbox', label: 'Inbox', group: 'werk' },
      { to: '/tasks', icon: 'check-list', label: 'Taken', permission: 'task:read', group: 'werk' },
      // Altijd zichtbaar, zonder recht: de lijst toont alleen initiatieven
      // waar je toegang toe hebt (lidmaatschap, net als de backend), en dit is
      // de enige weg terug naar het overzicht vanuit een initiatief. Met
      // 'lead:read' als voorwaarde zat een lid zonder dat recht vast.
      { to: '/initiatieven', icon: 'lightbulb', label: 'Initiatieven', group: 'werk' },
      { to: '/corpus', icon: 'network-structure', label: 'Beleid', permission: 'node:read', group: 'beleid' },
      // Kamerstukken and Debatten are views of it.
      { to: '/parlementair', icon: 'microphone', label: 'Kamer', permission: 'node:read', group: 'beleid' },
      { to: '/opdrachten', icon: 'euro-sign', label: 'Opdrachten', permission: 'opdracht:read', group: 'beleid' },
      // Samenwerking, smoelenboek and orgplaat are views of it, so one of the four is enough.
      ...(heeftOrganisatie
        ? [{ to: '/organisatie', icon: 'apartment-building', label: 'Organisatie', group: 'beleid' as const }]
        : []),
    ];
    return items.filter((item) => !item.permission || hasPermission(item.permission));
  }, [hasPermission, heeftOrganisatie]);

  const bottomNavItems = useMemo(() => {
    const items: NavItem[] = [
      { to: HELP_PATH, icon: 'book', label: 'Handleiding', group: 'overig' },
      { to: '/instellingen', icon: 'gear', label: 'Instellingen', group: 'overig' },
    ];
    if (mayOpenAdmin) items.push({ to: '/admin', icon: 'user-admin', label: 'Beheer', group: 'overig' });
    return items;
  }, [mayOpenAdmin]);

  return { navItems, bottomNavItems };
}
