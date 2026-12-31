import { useState } from 'react';
import { NlddListItemButton, NlddListItemLink } from '@/components/nldd/NlddLink';
import { cellText } from '@/components/inbox/cellText';
import { NAV_GROUP_LABELS, type NavGroup, type NavItem } from '@/components/layout/navItems';
import { usePhoneTabs } from '@/components/layout/phoneTabs';
import { PhoneTabsModal } from '@/components/layout/PhoneTabsModal';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePhoneNavStore, type RecentItem } from '@/store/phoneNav';

// Without "en zoeken": search is in the title bar on a phone.
const GROUPS: [NavGroup, string][] = [
  ['werk', NAV_GROUP_LABELS.werk],
  ['organisatie', NAV_GROUP_LABELS.organisatie],
  ['kennis', 'Kennis'],
];

const NO_RECENT: RecentItem[] = [];

function Places({ title, items }: { title: string; items: NavItem[] }) {
  if (items.length === 0) return null;
  return (
    <nldd-container gap="8">
      <nldd-title size="display-6" heading-level={2} text={title} />
      <nldd-list type="navigation" appearance="box-base" accessible-label={title}>
        {items.map((item) => (
          <NlddListItemLink key={item.to} to={item.to}>
            <nldd-icon-cell icon={item.icon} size="20" color="accent" />
            <nldd-spacer-cell size="12" />
            <nldd-text-cell text={item.label} />
            <nldd-icon-cell icon="chevron-right" size="16" color="secondary" />
          </NlddListItemLink>
        ))}
      </nldd-list>
    </nldd-container>
  );
}

function ActionRow({ icon, text, detail, onClick }: { icon: string; text: string; detail?: string; onClick: () => void }) {
  return (
    <NlddListItemButton onClick={onClick}>
      <nldd-icon-cell icon={icon} size="20" color="accent" />
      <nldd-spacer-cell size="12" />
      <nldd-text-cell text={text} {...(detail ? { 'supporting-text': cellText(detail) } : {})} />
    </NlddListItemButton>
  );
}

/** Every place without a tab of its own on a phone: the last tab, a page like any other. */
export function MeerPage() {
  const [editing, setEditing] = useState(false);
  const { rest, bottom } = usePhoneTabs();
  const { authenticated, logout, realIsAdmin, viewAsNonAdmin, toggleViewAsNonAdmin } = useAuth();
  const { currentPerson, currentPersonId } = useCurrentPerson();
  const recent = usePhoneNavStore((s) => (currentPersonId ? s.recent[currentPersonId] : undefined)) ?? NO_RECENT;

  return (
    <nldd-container gap="24">
      {recent.length > 0 && (
        <nldd-container gap="8">
          <nldd-title size="display-6" heading-level={2} text="Laatst geopend" />
          <nldd-list type="navigation" appearance="box-base" accessible-label="Laatst geopend">
            {recent.map((item) => (
              <NlddListItemLink key={item.to} to={item.to}>
                <nldd-text-cell text={cellText(item.text)} supporting-text={item.kind} />
                <nldd-icon-cell icon="chevron-right" size="16" color="secondary" />
              </NlddListItemLink>
            ))}
          </nldd-list>
        </nldd-container>
      )}

      {GROUPS.map(([group, title]) => (
        <Places key={group} title={title} items={rest.filter((item) => item.group === group)} />
      ))}
      <Places title="Beheer en instellingen" items={bottom} />

      <nldd-list appearance="box-base" accessible-label="Jouw app">
        <ActionRow icon="pencil-on-square" text="Tabs aanpassen" detail="Kies zelf wat er onderin staat" onClick={() => setEditing(true)} />
        {realIsAdmin && (
          <ActionRow
            icon={viewAsNonAdmin ? 'eye-slash' : 'eye'}
            text={viewAsNonAdmin ? 'Terug naar beheerweergave' : 'Bekijk als medewerker'}
            onClick={toggleViewAsNonAdmin}
          />
        )}
        {authenticated && <ActionRow icon="logout" text="Uitloggen" detail={currentPerson?.naam} onClick={logout} />}
      </nldd-list>

      {editing && <PhoneTabsModal onClose={() => setEditing(false)} />}
    </nldd-container>
  );
}
