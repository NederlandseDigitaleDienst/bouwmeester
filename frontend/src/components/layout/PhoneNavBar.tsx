import { useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { isModifiedClick } from '@/components/nldd/NlddLink';
import { usePermissions } from '@/hooks/usePermissions';
import { useUIStore } from '@/store/ui';
import { isCurrentPath } from '@/utils/navigation';

interface PhoneNavItem {
  to: string;
  icon: string;
  label: string;
  permission?: string;
}

/** The places people go to daily; everything else is behind Menu. */
const ITEMS: PhoneNavItem[] = [
  { to: '/', icon: 'inbox', label: 'Inbox' },
  { to: '/tasks', icon: 'check-list', label: 'Taken', permission: 'task:read' },
  { to: '/initiatieven', icon: 'chart-x-y-axis-line', label: 'Initiatieven' },
];

function NavTab({ item, current }: { item: PhoneNavItem; current: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  useNlddEvent(ref, 'click', (event) => {
    if (isModifiedClick(event as MouseEvent)) return;
    event.preventDefault();
    navigate(item.to);
  });
  return <nldd-tab-bar-item ref={ref} href={item.to} icon={item.icon} text={item.label} current={orUndef(current)} />;
}

function MenuTab() {
  const ref = useRef<HTMLElement>(null);
  const open = useUIStore((s) => s.setMobileSidebarOpen);
  useNlddEvent(ref, 'click', () => open(true));
  return <nldd-icon-button ref={ref} size="lg" appearance="neutral-transparent" icon="menu" text="Menu" popup-type="dialog" />;
}

/** The main navigation on a phone: a bar at the bottom, within reach of a thumb. */
export function PhoneNavBar() {
  const { pathname } = useLocation();
  const { hasPermission } = usePermissions();
  const items = ITEMS.filter((item) => !item.permission || hasPermission(item.permission));
  return (
    <nldd-container layout="row" gap="8" padding="8" vertical-alignment="center">
      <nldd-container grow width="0">
        <nldd-tab-bar navigation size="lg" variant="icon-and-text" accessible-label="Hoofdnavigatie">
          {items.map((item) => (
            <NavTab key={item.to} item={item} current={isCurrentPath(pathname, item.to)} />
          ))}
        </nldd-tab-bar>
      </nldd-container>
      <MenuTab />
    </nldd-container>
  );
}
