import { Link, useLocation } from 'react-router-dom';
import { useBrowserNotifications } from '@/hooks/useBrowserNotifications';
import { useUnreadCount } from '@/hooks/useNotifications';
import { currentTab, usePhoneTabs } from './phoneTabs';
import '@/phoneNavBar.css';

/**
 * The main navigation on a phone: five places of equal width at the bottom,
 * always the same ones in the same order. Everything else is on the page
 * behind Meer.
 *
 * Its own element: nldd-tab-bar is as wide as its tabs and fills the current
 * one, which reads as a switch between views. The icon, the badge and every
 * color are the design system's.
 */
export function PhoneNavBar() {
  const { pathname } = useLocation();
  const { tabs } = usePhoneTabs();
  const { data } = useUnreadCount();
  // The bell in the title bar does this on a wider screen.
  useBrowserNotifications();
  const unread = data?.count ?? 0;
  const current = currentTab(pathname, tabs);
  return (
    // nldd-lint-disable-next-line html-no-container -- the landmark of our own bar; no component renders one of this shape
    <nav aria-label="Hoofdnavigatie">
      <nldd-container layout="grid" column-count={tabs.length as 5} gap="0">
        {tabs.map((item) => (
          <Link key={item.to} to={item.to} className="phone-nav-tab" aria-current={item.to === current ? 'page' : undefined}>
            <nldd-icon icon={item.icon} size="24" aria-hidden="true" />
            {item.label}
            {item.to === '/' && unread > 0 && (
              <nldd-badge size="sm" color="critical" number={unread} accessible-label={`${unread} ongelezen`} />
            )}
          </Link>
        ))}
      </nldd-container>
    </nav>
  );
}
