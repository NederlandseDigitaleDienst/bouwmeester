import { useCallback, useRef } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { AccessRequestManager } from '@/components/admin/AccessRequestManager';
import { AuditLog } from '@/components/admin/AuditLog';
import { ConfigManager } from '@/components/admin/ConfigManager';
import { EdgeSchemaManager } from '@/components/admin/EdgeSchemaManager';
import { EenheidBeheerManager } from '@/components/admin/EenheidBeheerManager';
import { PlacementRequestManager } from '@/components/admin/PlacementRequestManager';
import { ReconciliationManager } from '@/components/admin/ReconciliationManager';
import { RoleManager } from '@/components/admin/RoleManager';
import { SharingManager } from '@/components/admin/SharingManager';
import { SyncStatusManager } from '@/components/admin/SyncStatusManager';
import { SystemInfo } from '@/components/admin/SystemInfo';
import {
  ADMIN_GROUPS,
  MOVED_PARTS,
  useAdminParts,
  type AdminGroup,
  type AdminPart,
  type AdminPartId,
} from '@/components/admin/useAdminParts';
import { VertrokkenManager } from '@/components/admin/VertrokkenManager';
import { VoorstellenManager } from '@/components/admin/VoorstellenManager';
import { WhitelistManager } from '@/components/admin/WhitelistManager';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { SectionTabs } from '@/components/common/SectionTabs';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddListItemLink } from '@/components/nldd/NlddLink';
import { useAuth } from '@/contexts/AuthContext';
import { useAdminAccess } from '@/hooks/useAdminAccess';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePhoneTitle } from '@/hooks/usePhoneTitle';

const PART_COMPONENTS: Record<AdminPartId, React.ComponentType> = {
  requests: AccessRequestManager,
  placements: PlacementRequestManager,
  voorstellen: VoorstellenManager,
  vertrokken: VertrokkenManager,
  reconciliation: ReconciliationManager,
  users: RoleManager,
  whitelist: WhitelistManager,
  eenheden: EenheidBeheerManager,
  sharing: SharingManager,
  'sync-status': SyncStatusManager,
  config: ConfigManager,
  schema: EdgeSchemaManager,
  system: SystemInfo,
  auditlog: AuditLog,
};

/** Something to decide on, or a count that could not be read. */
const waits = (part: AdminPart) => part.count > 0 || part.failed;

function NothingWaits() {
  return (
    <EmptyState
      icon="check-mark"
      title="Niets te beoordelen"
      description="Verzoeken en voorstellen die op een besluit wachten, komen hier te staan."
    />
  );
}

/** Everything as a grouped list, with what waits on top: the first screen of Beheer on a phone. */
function PartIndex({ parts, counting }: { parts: AdminPart[]; counting: boolean }) {
  return (
    <nldd-container gap="24">
      {ADMIN_GROUPS.map(({ id, label }) => {
        const inGroup = parts.filter((p) => p.group === id);
        if (inGroup.length === 0) return null;
        const rows = id === 'beoordelen' ? inGroup.filter(waits) : inGroup;
        return (
          <nldd-container key={id} gap="8">
            <nldd-title size="display-6"><h2>{label}</h2></nldd-title>
            <nldd-list type="navigation" appearance="box-base" accessible-label={`Beheer: ${label}`}>
              {rows.map((part) => (
                <NlddListItemLink key={part.id} to={`/admin?tab=${part.id}`}>
                  <nldd-icon-cell icon={part.icon} size="20" color="accent" />
                  <nldd-spacer-cell size="12" />
                  <nldd-text-cell text={part.label} />
                  {part.count > 0 && (
                    <nldd-cell width="fit-content">
                      <nldd-badge color="critical" number={part.count} accessible-label={`${part.count} te beoordelen`} />
                    </nldd-cell>
                  )}
                  <nldd-spacer-cell size="8" />
                  <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
                </NlddListItemLink>
              ))}
              <nldd-inline-dialog
                slot="empty"
                {...(counting ? { variant: 'loading' as const } : {})}
                text={counting ? 'Kijken wat er wacht' : 'Niets te beoordelen'}
              />
            </nldd-list>
          </nldd-container>
        );
      })}
    </nldd-container>
  );
}

/** The parts within a group. A menu bar, because it puts what does not fit behind one button. */
function PartBar({ parts, current, onSelect }: { parts: AdminPart[]; current?: AdminPartId; onSelect: (id: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(
    ref,
    'click',
    useCallback(
      (event: Event) => {
        // The composed path rather than `closest`: the click starts on a button
        // inside the item's shadow root, and `closest` stops at that root.
        const item = event
          .composedPath()
          .find((node): node is HTMLElement => node instanceof HTMLElement && node.localName === 'nldd-menu-bar-item');
        if (item?.dataset.tabId) onSelect(item.dataset.tabId);
      },
      [onSelect],
    ),
  );
  return (
    <nldd-menu-bar ref={ref} accessible-label="Onderdelen" overflow-text="Meer">
      {parts.map((part) => (
        <nldd-menu-bar-item
          key={part.id}
          text={part.count > 0 ? `${part.label} (${part.count})` : part.label}
          current={part.id === current ? true : undefined}
          data-tab-id={part.id}
        />
      ))}
    </nldd-menu-bar>
  );
}

/** One part. On a phone it is a screen of its own, with a way back to the index. */
function PartView({ part, withBack }: { part: AdminPart; withBack: boolean }) {
  usePhoneTitle(part.label, withBack ? 'Beheer' : undefined, withBack ? '/admin' : undefined);
  const Part = PART_COMPONENTS[part.id];
  return <Part />;
}

function Beheer() {
  const { parts, counting } = useAdminParts();
  const [searchParams, setSearchParams] = useSearchParams();
  const isPhone = useIsPhone();
  const select = useCallback((tab: string) => setSearchParams({ tab }), [setSearchParams]);

  const moved = MOVED_PARTS[searchParams.get('tab') ?? ''];
  if (moved) return <Navigate to={`/admin?${moved}`} replace />;

  // Who only has one thing here gets that thing, without an index or tabs around it.
  const only = parts.length === 1 ? parts[0] : undefined;
  const requested = only ?? parts.find((p) => p.id === searchParams.get('tab'));
  if (isPhone && !requested && parts.length > 0) return <PartIndex parts={parts} counting={counting} />;

  const groups = ADMIN_GROUPS.filter(({ id }) => parts.some((p) => p.group === id));
  const group = requested?.group ?? groups[0]?.id;
  const inGroup = parts.filter((p) => p.group === group);
  // What waits has a place in the bar only while it waits, or while someone is on it.
  const shown = group === 'beoordelen' ? inGroup.filter((p) => waits(p) || p === requested) : inGroup;
  const active = requested ?? shown[0];

  const openGroup = (id: AdminGroup) => {
    // Without a part in the address, "Te beoordelen" picks the first one that waits.
    if (id === 'beoordelen') setSearchParams({});
    else select(parts.find((p) => p.group === id)?.id ?? '');
  };

  return (
    <nldd-container gap="24">
      {!isPhone && (groups.length > 1 || shown.length > 1) && (
        <nldd-container gap="12">
          {groups.length > 1 && group && (
            <SectionTabs
              value={group}
              options={groups.map(({ id, label }) => ({
                value: id,
                label,
                count: parts.reduce((sum, p) => (p.group === id ? sum + p.count : sum), 0),
              }))}
              onChange={openGroup}
              accessibleLabel="Beheer"
            />
          )}
          {shown.length > 1 && <PartBar parts={shown} current={active?.id} onSelect={select} />}
        </nldd-container>
      )}
      {active ? (
        <PartView key={active.id} part={active} withBack={!only} />
      ) : counting ? (
        <LoadingSpinner padding="32" />
      ) : (
        <NothingWaits />
      )}
    </nldd-container>
  );
}

export function AdminPage() {
  const { person, oidcConfigured, loading, viewAsNonAdmin } = useAuth();
  const mayOpen = useAdminAccess();

  if (loading) return null;
  if (viewAsNonAdmin || (oidcConfigured && (!person || !mayOpen))) return <Navigate to="/" replace />;
  return <Beheer />;
}
