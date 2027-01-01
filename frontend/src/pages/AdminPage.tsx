import { useCallback, useRef } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePhoneTitle } from '@/hooks/usePhoneTitle';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddListItemLink } from '@/components/nldd/NlddLink';
import { ApiKeyManager } from '@/components/admin/ApiKeyManager';
import { WhitelistManager } from '@/components/admin/WhitelistManager';
import { DatabaseBackup } from '@/components/admin/DatabaseBackup';
import { AccessRequestManager } from '@/components/admin/AccessRequestManager';
import { PlacementRequestManager } from '@/components/admin/PlacementRequestManager';
import { ConfigManager } from '@/components/admin/ConfigManager';
import { EdgeSchemaManager } from '@/components/admin/EdgeSchemaManager';
import { SharingManager } from '@/components/admin/SharingManager';
import { RoleManager } from '@/components/admin/RoleManager';
import { EenheidBeheerManager } from '@/components/admin/EenheidBeheerManager';
import { ReconciliationManager } from '@/components/admin/ReconciliationManager';
import { VertrokkenManager } from '@/components/admin/VertrokkenManager';
import { VoorstellenManager } from '@/components/admin/VoorstellenManager';
import { SyncStatusManager } from '@/components/admin/SyncStatusManager';
import { SystemInfo } from '@/components/admin/SystemInfo';
import { KringManager } from '@/components/admin/KringManager';

type Tab =
  | 'whitelist'
  | 'database'
  | 'requests'
  | 'placements'
  | 'config'
  | 'schema'
  | 'users'
  | 'api-keys'
  | 'sharing'
  | 'eenheden'
  | 'kringen'
  | 'reconciliation'
  | 'vertrokken'
  | 'voorstellen'
  | 'sync-status'
  | 'system';

interface AdminSection {
  id: Tab;
  label: string;
  icon: string;
  group: 'Toegang' | 'Organisatie' | 'Applicatie';
  visible: boolean;
}

const GROUPS = ['Toegang', 'Organisatie', 'Applicatie'] as const;

const SECTION_COMPONENTS: Record<Tab, React.ComponentType> = {
  whitelist: WhitelistManager,
  requests: AccessRequestManager,
  placements: PlacementRequestManager,
  users: RoleManager,
  'api-keys': ApiKeyManager,
  database: DatabaseBackup,
  config: ConfigManager,
  schema: EdgeSchemaManager,
  sharing: SharingManager,
  eenheden: EenheidBeheerManager,
  kringen: KringManager,
  reconciliation: ReconciliationManager,
  vertrokken: VertrokkenManager,
  voorstellen: VoorstellenManager,
  'sync-status': SyncStatusManager,
  system: SystemInfo,
};

/** The sections as a grouped list: the first screen of Beheer on a phone. */
function SectionIndex({ sections }: { sections: AdminSection[] }) {
  return (
    <nldd-container gap="24">
      {GROUPS.map((group) => {
        const rows = sections.filter((s) => s.group === group);
        if (rows.length === 0) return null;
        return (
          <nldd-container key={group} gap="8">
            <nldd-title size="display-6"><h2>{group}</h2></nldd-title>
            <nldd-list type="navigation" appearance="box-base" accessible-label={`Beheer: ${group}`}>
              {rows.map((s) => (
                <NlddListItemLink key={s.id} to={`/admin?tab=${s.id}`}>
                  <nldd-icon-cell icon={s.icon} size="20" color="accent" />
                  <nldd-spacer-cell size="12" />
                  <nldd-text-cell text={s.label} />
                  <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
                </NlddListItemLink>
              ))}
            </nldd-list>
          </nldd-container>
        );
      })}
    </nldd-container>
  );
}

/** One section. On a phone it is a screen of its own, with a way back to the index. */
function SectionView({ section }: { section: AdminSection }) {
  usePhoneTitle(section.label, 'Beheer', '/admin');
  const Section = SECTION_COMPONENTS[section.id];
  return <Section />;
}

export function AdminPage() {
  const { person, oidcConfigured, loading, viewAsNonAdmin } = useAuth();
  const { hasPermission, hasAnyPermission, hasSystemPermission, isSuperAdmin } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const isPhone = useIsPhone();

  const isManager = (person?.managed_eenheden?.length ?? 0) > 0;
  const canAdmin = hasAnyPermission(
    'whitelist:manage',
    'people:manage',
    'config:manage',
    'database:backup',
    'people:assign_role',
    'org:manage',
  );

  // A menu bar, not a tab bar: twelve sections do not fit on one row, and
  // nldd-tab-bar has no overflow of its own, so every label ellipsed away to
  // "Toegan…", "Verzoek…". The menu bar measures what fits and puts the rest
  // behind one overflow button, so the visible labels stay whole.
  //
  // Its items are buttons, so the click comes off the item rather than a
  // `tab-change` event. The listener sits on the bar and reads the id back off
  // the item, which keeps working when items move into the overflow menu.
  const menuBarRef = useRef<HTMLElement>(null);
  useNlddEvent(
    menuBarRef,
    'click',
    useCallback(
      (event: Event) => {
        // Walk the composed path rather than `closest`: the click starts on a
        // button inside the item's shadow root, and `closest` stops at that
        // root instead of crossing back out to the host.
        const item = event
          .composedPath()
          .find(
            (node): node is HTMLElement =>
              node instanceof HTMLElement && node.localName === 'nldd-menu-bar-item',
          );
        const tab = item?.dataset.tabId;
        if (tab) setSearchParams({ tab });
      },
      [setSearchParams],
    ),
  );

  if (loading) {
    return null;
  }

  if (viewAsNonAdmin || (oidcConfigured && (!person || (!canAdmin && !isManager)))) {
    return <Navigate to="/" replace />;
  }

  const allSections: AdminSection[] = [
    { id: 'whitelist', label: 'Toegangslijst', icon: 'shield', group: 'Toegang', visible: hasPermission('whitelist:manage') },
    { id: 'requests', label: 'Verzoeken', icon: 'inbox', group: 'Toegang', visible: hasPermission('whitelist:manage') },
    { id: 'placements', label: 'Teamverzoeken', icon: 'users', group: 'Toegang', visible: hasPermission('people:manage') || isManager },
    { id: 'users', label: 'Gebruikers', icon: 'person', group: 'Toegang', visible: hasPermission('people:assign_role') },
    { id: 'api-keys', label: 'API-sleutels', icon: 'key', group: 'Toegang', visible: hasSystemPermission('whitelist:manage') },
    { id: 'eenheden', label: 'Eenheden', icon: 'apartment-building', group: 'Organisatie', visible: hasPermission('org:manage') },
    { id: 'sharing', label: 'Delen', icon: 'share', group: 'Organisatie', visible: hasPermission('org:manage') },
    { id: 'kringen', label: 'Kringen', icon: 'person-text-rectangle', group: 'Organisatie', visible: isSuperAdmin },
    { id: 'reconciliation', label: 'Reconciliatie', icon: 'git-merge', group: 'Organisatie', visible: hasSystemPermission('org:manage') },
    { id: 'vertrokken', label: 'Vertrokken', icon: 'person', group: 'Organisatie', visible: hasSystemPermission('org:manage') },
    { id: 'voorstellen', label: 'Voorstellen', icon: 'person-badge-plus', group: 'Organisatie', visible: isSuperAdmin },
    { id: 'sync-status', label: 'Sync-status', icon: 'refresh', group: 'Organisatie', visible: hasSystemPermission('org:manage') },
    { id: 'config', label: 'Omgevingsvariabelen', icon: 'gear', group: 'Applicatie', visible: hasPermission('config:manage') },
    { id: 'schema', label: 'Relatieschema', icon: 'link', group: 'Applicatie', visible: hasSystemPermission('config:manage') },
    { id: 'database', label: 'Database', icon: 'database', group: 'Applicatie', visible: hasPermission('database:backup') },
    { id: 'system', label: 'Systeem', icon: 'blocks-9', group: 'Applicatie', visible: hasPermission('config:manage') },
  ];
  const sections = allSections.filter((s) => s.visible);

  // Without `?tab=` a phone shows the index; wider screens open the first section.
  // So does a link to a section that does not exist or that they may not see.
  const tabParam = sections.find((s) => s.id === searchParams.get('tab'))?.id;
  const activeTab = tabParam ?? (isPhone ? null : sections[0]?.id);
  if (isPhone && !activeTab) return <SectionIndex sections={sections} />;

  // Only render a section the person may see.
  const active = sections.find((s) => s.id === activeTab);

  return (
    <nldd-container gap="24">
      {!isPhone && (
        <nldd-menu-bar ref={menuBarRef} accessible-label="Beheeronderdelen" overflow-text="Meer">
          {sections.map((s) => (
            <nldd-menu-bar-item
              key={s.id}
              text={s.label}
              current={activeTab === s.id ? true : undefined}
              data-tab-id={s.id}
            />
          ))}
        </nldd-menu-bar>
      )}
      {active && <SectionView section={active} />}
    </nldd-container>
  );
}
