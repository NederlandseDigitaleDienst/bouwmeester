import { Fragment, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import logoImg from '/logo.png?url';
import { useUIStore } from '@/store/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useManagedEenheden } from '@/hooks/useOrganisatie';
import { fotoUrl } from '@/api/smoelenboek';
import { useMijnKringen, useZichtbareFotos } from '@/hooks/useSmoelenboek';
import { formatOrganisatieType } from '@/types';
import { NlddListItemLink, NlddListItemButton } from '@/components/nldd/NlddLink';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';

/** Accessible name per navigation group; each group is its own nav landmark. */
const NAV_GROUP_LABELS: Record<'werk' | 'organisatie' | 'kennis', string> = {
  werk: 'Werk',
  organisatie: 'Organisatie en opdrachten',
  kennis: 'Kennis en zoeken',
};

interface SidebarProps {
  /** Rendered inside the split view's own sheet on narrow screens. */
  mobile?: boolean;
}

interface NavItem {
  to: string;
  /** An nldd-icon name; the cells take a name, not an <Icon> element. */
  icon: string;
  label: string;
  permission?: string;
  /** Items are drawn per group, with a divider between groups. */
  group: 'werk' | 'organisatie' | 'kennis';
}

export function Sidebar({ mobile }: SidebarProps) {
  const { sidebarOpen, toggleSidebar, setMobileSidebarOpen } = useUIStore();
  const { person: authPerson, authenticated, logout, realIsAdmin, viewAsNonAdmin, toggleViewAsNonAdmin } = useAuth();
  const { currentPerson, currentPersonId } = useCurrentPerson();
  const { data: fotos } = useZichtbareFotos();
  const eigenFoto = currentPerson ? fotos?.[currentPerson.id] : undefined;
  const { data: managedEenheden } = useManagedEenheden(currentPersonId ?? undefined);
  const { hasPermission, hasAnyPermission } = usePermissions();
  const location = useLocation();
  // The smoelenboek exists only for people in a circle.
  const { data: mijnKringen } = useMijnKringen();
  const inKring = (mijnKringen?.length ?? 0) > 0;

  // Inside the sheet the sidebar is always expanded (with labels).
  const expanded = mobile || sidebarOpen;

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

  /** Match the previous NavLink behaviour: exact for "/", prefix for the rest. */
  const isCurrent = (to: string) => {
    const path = to.split('?')[0];
    if (path === '/') return location.pathname === '/';
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  const closeSheet = () => {
    if (mobile) setMobileSidebarOpen(false);
  };

  /**
   * Eleven items in one strip is a wall of words to scan. Drawing them per
   * group with a line in between keeps the same routes and rights, and only
   * changes how quickly you find one. The design guidelines push further than
   * this, preferring the content itself to carry the navigation.
   */
  const renderGrouped = (items: NavItem[]) => {
    const order: NavItem['group'][] = ['werk', 'organisatie', 'kennis'];
    const groups = order
      .map((group) => items.filter((item) => item.group === group))
      .filter((group) => group.length > 0);

    return groups.map((group, index) => (
      <Fragment key={group[0].to}>
        {index > 0 && <nldd-divider />}
        <nldd-list
          type="navigation"
          appearance="simple"
          dividers="never"
          accessible-label={NAV_GROUP_LABELS[group[0].group]}
        >
          {renderItems(group)}
        </nldd-list>
      </Fragment>
    ));
  };

  /** Collapsed, a row shows its icon alone; `rowName` then gives it its name. */
  const renderCells = (icon: string, label: string) => (
    <>
      <nldd-icon-cell icon={icon} size="20" />
      {expanded && (
        <>
          <nldd-spacer-cell size="12" />
          <nldd-text-cell text={label} />
        </>
      )}
    </>
  );
  const rowName = (label: string) => (expanded ? {} : { accessibleLabel: label });

  const renderItems = (items: NavItem[]) =>
    items.map((item) => (
      <NlddListItemLink
        key={item.to}
        to={item.to}
        current={isCurrent(item.to)}
        onNavigate={closeSheet}
        {...rowName(item.label)}
      >
        {renderCells(item.icon, item.label)}
      </NlddListItemLink>
    ));

  // Close the sheet first: logging out leaves the page, and the view-as
  // switch changes what the menu itself shows.
  const runAction = (action: () => void) => () => {
    closeSheet();
    action();
  };

  const weergaveLabel = viewAsNonAdmin ? 'Terug naar beheerweergave' : 'Bekijk als medewerker';
  // The slots of the nldd-page around it (AppLayout): the header and the footer
  // stay in place while the list between them scrolls.
  return (
    <>
      {/* Collapsed the pane is 60px, which does not fit a 32px logo and a 32px
          button beside each other. They stack there instead, so the toggle stays
          reachable: it is the only way back out. */}
      <nldd-container
        slot="header"
        layout={expanded ? 'row' : 'stack'}
        gap={expanded ? '12' : '8'}
        vertical-alignment="center"
        horizontal-alignment={expanded ? undefined : 'center'}
        padding-inline={expanded ? '12' : '8'}
        padding-block="12"
      >
        <nldd-image src={logoImg} decorative width="32" height={32} shape="circle" />
        {expanded && (
          <nldd-container grow width="0">
            <nldd-text size="md" weight="bold"><p>Bouwmeester</p></nldd-text>
          </nldd-container>
        )}
        {!mobile && (
          <NlddIconButton
            icon={sidebarOpen ? 'sidebar-left' : 'sidebar-right'}
            variant="neutral-transparent"
            size="sm"
            accessibleLabel={sidebarOpen ? 'Zijbalk inklappen' : 'Zijbalk uitklappen'}
            onClick={toggleSidebar}
          />
        )}
      </nldd-container>

      {/* An interactive row in a simple list pulls itself 8px outward, so 20
          leaves a 12px gutter. Collapsed it centers the 20px icon in the 60px
          pane, in line with the logo and the toggle above it. */}
      <nldd-container padding-inline="20">{renderGrouped(navItems)}</nldd-container>

      <nldd-container slot="footer" padding-inline="20" padding-bottom="8">
        <nldd-list
          type="navigation"
          appearance="simple"
          dividers="never"
          accessible-label="Beheer en instellingen"
        >
          {/* On a phone the title bar has no room for the avatar, so who you are
              logged in as is here, with the settings and logging out. */}
          {mobile && currentPerson && (
            <nldd-list-item>
              <nldd-cell>
                <nldd-avatar
                  size="20"
                  name={currentPerson.naam}
                  {...(eigenFoto ? { src: fotoUrl(currentPerson.id, eigenFoto) } : {})}
                  decorative
                />
              </nldd-cell>
              <nldd-spacer-cell size="12" />
              <nldd-text-cell text={`**${currentPerson.naam.replace(/\*\*/g, '')}**`} supporting-text="Ingelogd" />
            </nldd-list-item>
          )}
          {renderItems(bottomNavItems)}
          {/* Actions rather than places, so button rows; a navigation list
              supports those alongside its links. They live here and not in the
              header because they are rarely used and the header toolbar is
              full. */}
          {realIsAdmin && (
            <NlddListItemButton onClick={runAction(toggleViewAsNonAdmin)} {...rowName(weergaveLabel)}>
              {renderCells(viewAsNonAdmin ? 'eye-slash' : 'eye', weergaveLabel)}
            </NlddListItemButton>
          )}
          {authenticated && (
            <NlddListItemButton onClick={runAction(logout)} {...rowName('Uitloggen')}>
              {renderCells('logout', 'Uitloggen')}
            </NlddListItemButton>
          )}
        </nldd-list>
      </nldd-container>
    </>
  );
}
