import { useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useManagedEenheden } from '@/hooks/useOrganisatie';
import { useMijnKringen } from '@/hooks/useSmoelenboek';
import { formatOrganisatieType } from '@/types';

export type NavGroup = 'werk' | 'organisatie' | 'kennis';

/** Name per navigation group; in the sidebar each group is its own nav landmark. */
export const NAV_GROUP_LABELS: Record<NavGroup, string> = {
  werk: 'Werk',
  organisatie: 'Organisatie en opdrachten',
  kennis: 'Kennis en zoeken',
};

export interface NavItem {
  to: string;
  /** An nldd-icon name; the cells take a name, not an <Icon> element. */
  icon: string;
  label: string;
  permission?: string;
  /** Items are drawn per group, with a divider between groups. */
  group: NavGroup;
}

/** The places this person may go to, for the sidebar and for the phone navigation. */
export function useNavItems(): { navItems: NavItem[]; bottomNavItems: NavItem[] } {
  const { person: authPerson } = useAuth();
  const { currentPersonId } = useCurrentPerson();
  const { data: managedEenheden } = useManagedEenheden(currentPersonId ?? undefined);
  const { hasPermission, hasAnyPermission } = usePermissions();
  // The smoelenboek exists only for people in a circle.
  const { data: mijnKringen } = useMijnKringen();
  const inKring = (mijnKringen?.length ?? 0) > 0;

  const eenheidLabel = useMemo(() => {
    const first = managedEenheden?.[0];
    if (first) return formatOrganisatieType(first.type);
    return 'Eenheid';
  }, [managedEenheden]);

  const navItems = useMemo(() => {
    const items: NavItem[] = [
      { to: '/', icon: 'inbox', label: 'Inbox', group: 'werk' },
      { to: '/corpus', icon: 'network-structure', label: 'Corpus', permission: 'node:read', group: 'werk' },
      { to: '/tasks', icon: 'check-list', label: 'Taken', permission: 'task:read', group: 'werk' },
      {
        to: '/organisatie',
        icon: 'apartment-building',
        label: 'Organisatie',
        permission: 'org:read',
        group: 'organisatie',
      },
      { to: '/eenheid-overzicht', icon: 'users', label: eenheidLabel, permission: 'org:read', group: 'organisatie' },
      { to: '/opdrachten', icon: 'euro-sign', label: 'Opdrachten', permission: 'opdracht:read', group: 'organisatie' },
      // Altijd zichtbaar, zonder recht: de lijst toont alleen initiatieven
      // waar je toegang toe hebt (lidmaatschap, net als de backend), en dit is
      // de enige weg terug naar het overzicht vanuit een initiatief. Met
      // 'lead:read' als voorwaarde zat een lid zonder dat recht vast.
      {
        to: '/initiatieven',
        icon: 'chart-x-y-axis-line',
        label: 'Initiatieven',
        group: 'organisatie',
      },
      ...(inKring
        ? [{ to: '/smoelenboek', icon: 'person-text-rectangle', label: 'Smoelenboek', group: 'organisatie' as const }]
        : []),
      { to: '/orgplaat', icon: 'tree-structure', label: 'Orgplaat', permission: 'orgplaat:read', group: 'organisatie' },
      {
        to: '/samenwerkingsverbanden',
        icon: 'handshake',
        label: 'Samenwerking',
        permission: 'samenwerkingsverband:read',
        group: 'organisatie',
      },
      { to: '/parlementair', icon: 'file-text', label: 'Kamerstukken', permission: 'node:read', group: 'kennis' },
      { to: '/debatten', icon: 'microphone', label: 'Debatten', permission: 'node:read', group: 'kennis' },
      { to: '/search', icon: 'magnifier', label: 'Zoeken', group: 'kennis' },
      { to: '/docs', icon: 'book', label: 'Handleiding', group: 'kennis' },
    ];
    return items.filter((item) => !item.permission || hasPermission(item.permission));
  }, [eenheidLabel, hasPermission, inKring]);

  const bottomNavItems = useMemo(() => {
    const items: NavItem[] = [
      { to: '/instellingen', icon: 'gear', label: 'Instellingen', group: 'werk' },
    ];
    const canAdmin = hasAnyPermission(
      'whitelist:manage',
      'people:manage',
      'config:manage',
      'database:backup',
      'people:assign_role',
      'org:manage',
    );
    const isManager = (authPerson?.managed_eenheden?.length ?? 0) > 0;
    if (hasPermission('audit:read')) {
      items.push({
        to: '/auditlog',
        icon: 'clock-arrow-counter-clockwise',
        label: 'Auditlog',
        group: 'werk',
      });
    }
    if (canAdmin) {
      items.push({ to: '/admin', icon: 'shield', label: 'Beheer', group: 'werk' });
    } else if (isManager) {
      items.push({ to: '/admin?tab=placements', icon: 'shield', label: 'Beheer', group: 'werk' });
    }
    return items;
  }, [authPerson?.managed_eenheden, hasPermission, hasAnyPermission]);

  return { navItems, bottomNavItems };
}
