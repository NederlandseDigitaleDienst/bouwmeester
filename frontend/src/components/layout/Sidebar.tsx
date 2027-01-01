import { Fragment } from 'react';
import { useLocation } from 'react-router-dom';
import logoImg from '/logo.png?url';
import { useUIStore } from '@/store/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { fotoUrl } from '@/api/smoelenboek';
import { useUnreadCount } from '@/hooks/useNotifications';
import { usePreparePage } from '@/hooks/usePrepare';
import { useZichtbareFotos } from '@/hooks/useSmoelenboek';
import { NlddListItemLink, NlddListItemButton } from '@/components/nldd/NlddLink';
import { NAV_GROUP_LABELS, useNavItems, type NavItem } from './navItems';
import { isCurrentPath } from '@/utils/navigation';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';

interface SidebarProps {
  /** Rendered inside the split view's own sheet on narrow screens. */
  mobile?: boolean;
}

export function Sidebar({ mobile }: SidebarProps) {
  const { sidebarOpen, toggleSidebar, setMobileSidebarOpen } = useUIStore();
  const { authenticated, logout, realIsAdmin, viewAsNonAdmin, toggleViewAsNonAdmin } = useAuth();
  const { currentPerson } = useCurrentPerson();
  const { data: fotos } = useZichtbareFotos();
  const eigenFoto = currentPerson ? fotos?.[currentPerson.id] : undefined;
  const location = useLocation();
  // Inside the sheet the sidebar is always expanded (with labels).
  const expanded = mobile || sidebarOpen;

  const { navItems, bottomNavItems } = useNavItems();
  const prepare = usePreparePage();
  const { data: unreadData } = useUnreadCount();
  const unread = unreadData?.count ?? 0;

  const isCurrent = (to: string) => isCurrentPath(location.pathname, to);

  const closeSheet = () => {
    if (mobile) setMobileSidebarOpen(false);
  };

  /** Per group under its name. Collapsed there is no room for a name, and a line keeps them apart. */
  const renderGrouped = (items: NavItem[]) => {
    const order: NavItem['group'][] = ['werk', 'beleid'];
    const groups = order
      .map((group) => items.filter((item) => item.group === group))
      .filter((group) => group.length > 0);

    return groups.map((group, index) => {
      const label = NAV_GROUP_LABELS[group[0].group];
      return (
        <Fragment key={group[0].group}>
          {index > 0 && (expanded ? <nldd-spacer size="8" /> : <nldd-divider />)}
          {expanded && (
            <nldd-container padding-top="8" padding-bottom="4">
              <nldd-title size="display-6" heading-level={2} text={label} />
            </nldd-container>
          )}
          <nldd-list type="navigation" appearance="simple" dividers="never" accessible-label={label}>
            {renderItems(group)}
          </nldd-list>
        </Fragment>
      );
    });
  };

  /** Collapsed, a row shows its icon alone; `rowName` then gives it its name. */
  const renderCells = (icon: string, label: string, count = 0) => (
    <>
      <nldd-icon-cell icon={icon} size="20" />
      {expanded && (
        <>
          <nldd-spacer-cell size="12" />
          <nldd-text-cell text={label} />
        </>
      )}
      {count > 0 && (
        <nldd-cell width="fit-content">
          <nldd-badge size="sm" color="critical" number={count} accessible-label={`${count} ongelezen`} />
        </nldd-cell>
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
        onIntent={() => void prepare(item.to)}
        {...rowName(item.to === '/' && unread > 0 ? `${item.label}, ${unread} ongelezen` : item.label)}
      >
        {renderCells(item.icon, item.label, item.to === '/' ? unread : 0)}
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
          accessible-label={NAV_GROUP_LABELS.overig}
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
