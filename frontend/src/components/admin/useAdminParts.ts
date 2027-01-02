import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getVoorstellen } from '@/api/organisatieVoorstellen';
import { listReconciliations } from '@/api/reconciliation';
import { getSyncStatus } from '@/api/syncStatus';
import { getVertrokken } from '@/api/vertrek';
import { useAccessRequests } from '@/hooks/useAdmin';
import { usePendingPlacements } from '@/hooks/useOrgPlacements';
import { usePermissions } from '@/hooks/usePermissions';
import { needsAttention } from './syncText';

export type AdminGroup = 'beoordelen' | 'mensen' | 'organisatie' | 'applicatie' | 'auditlog';

/** The id is what stands in `/admin?tab=`. Notifications link to it, so an id stays what it is. */
export type AdminPartId =
  | 'requests'
  | 'placements'
  | 'voorstellen'
  | 'vertrokken'
  | 'reconciliation'
  | 'users'
  | 'whitelist'
  | 'eerdere-verzoeken'
  | 'api-keys'
  | 'eenheden'
  | 'samenvoegen'
  | 'sharing'
  | 'sync-status'
  | 'config'
  | 'schema'
  | 'system'
  | 'auditlog';

export interface AdminPart {
  id: AdminPartId;
  label: string;
  icon: string;
  group: AdminGroup;
  /** How many things wait for a decision. */
  count: number;
  /** Who or what waits, one for each thing; the Inbox names them. */
  waiting: string[];
  /** How many someone else was asked to decide on; they can be taken back here. */
  elsewhere?: number;
  /** The count could not be read, so the part itself has to say what is wrong. */
  failed: boolean;
}

export const ADMIN_GROUPS: { id: AdminGroup; label: string }[] = [
  { id: 'beoordelen', label: 'Te beoordelen' },
  { id: 'mensen', label: 'Mensen' },
  { id: 'organisatie', label: 'Organisatie' },
  { id: 'applicatie', label: 'Applicatie' },
  { id: 'auditlog', label: 'Auditlog' },
];

/** Where a part went that used to have a place of its own, so an old link still gets there. */
export const MOVED_PARTS: Record<string, string> = {
  kringen: 'tab=eenheden',
  database: 'tab=system',
};

/**
 * The parts of Beheer this person may use, with what waits in each.
 *
 * The rights follow the backend. The access list, the configuration and the
 * database take a role for the whole system: an administrator of one ministry
 * holds those permissions too, but the server refuses them there.
 */
export function useAdminParts(): { parts: AdminPart[]; counting: boolean } {
  const { hasPermission, hasSystemPermission, isSuperAdmin, leadsAnEenheid } = usePermissions();

  const access = hasSystemPermission('whitelist:manage');
  const placing = hasPermission('people:manage') || leadsAnEenheid;
  const organisation = hasSystemPermission('org:manage');
  const units = hasPermission('org:manage');
  const config = hasSystemPermission('config:manage');

  const requests = useAccessRequests('pending', access);
  const placements = usePendingPlacements(placing);
  const proposals = useQuery({ queryKey: ['organisatie-voorstellen'], queryFn: getVoorstellen, enabled: isSuperAdmin || placing });
  // A super admin also gets what is with someone else now.
  const mine = (proposals.data ?? []).filter((v) => !v.ligt_bij);
  const departures = useQuery({ queryKey: ['vertrokken'], queryFn: getVertrokken, enabled: organisation });
  const doubles = useQuery({
    queryKey: ['reconciliation', 'open'],
    queryFn: () => listReconciliations('open'),
    enabled: organisation,
  });
  const sources = useQuery({ queryKey: ['sync-status'], queryFn: getSyncStatus, enabled: organisation });

  function waiting<T>(query: UseQueryResult<T[]>, nameOf: (item: T) => string | null) {
    return {
      count: query.data?.length ?? 0,
      waiting: (query.data ?? []).map((item) => nameOf(item) ?? ''),
      failed: query.isLoadingError,
    };
  }
  const nothing = { count: 0, waiting: [], failed: false };

  const all: (AdminPart & { visible: boolean })[] = [
    { id: 'requests', label: 'Toegangsverzoeken', icon: 'shield', group: 'beoordelen', visible: access, ...waiting(requests, (r) => r.naam) },
    { id: 'placements', label: 'Teamverzoeken', icon: 'users', group: 'beoordelen', visible: placing, ...waiting(placements, (p) => p.person_naam) },
    {
      id: 'voorstellen',
      label: 'Voorstellen',
      icon: 'person-badge-plus',
      group: 'beoordelen',
      // Who leads an eenheid only has this while a super admin handed something over.
      visible: isSuperAdmin || proposals.isLoadingError || !!proposals.data?.length,
      count: mine.length,
      waiting: mine.map((v) => v.person_naam),
      elsewhere: (proposals.data?.length ?? 0) - mine.length,
      failed: proposals.isLoadingError,
    },
    { id: 'vertrokken', label: 'Vertrokken', icon: 'person', group: 'beoordelen', visible: organisation, ...waiting(departures, (v) => v.naam) },
    { id: 'reconciliation', label: 'Dubbele eenheden', icon: 'git-merge', group: 'beoordelen', visible: organisation, ...waiting(doubles, (d) => d.handmatige_naam) },

    { id: 'users', label: 'Gebruikers', icon: 'person', group: 'mensen', visible: hasPermission('people:assign_role'), ...nothing },
    { id: 'whitelist', label: 'Toegang', icon: 'shield', group: 'mensen', visible: access, ...nothing },
    { id: 'eerdere-verzoeken', label: 'Eerdere verzoeken', icon: 'clock-arrow-counter-clockwise', group: 'mensen', visible: access, ...nothing },
    { id: 'api-keys', label: 'API-sleutels', icon: 'key', group: 'mensen', visible: access, ...nothing },

    { id: 'eenheden', label: 'Eenheden', icon: 'apartment-building', group: 'organisatie', visible: units, ...nothing },
    { id: 'samenvoegen', label: 'Samenvoegen', icon: 'git-merge', group: 'organisatie', visible: organisation, ...nothing },
    { id: 'sharing', label: 'Delen', icon: 'share', group: 'organisatie', visible: units, ...nothing },
    {
      id: 'sync-status',
      label: 'Bronnen',
      icon: 'refresh',
      group: 'organisatie',
      visible: organisation,
      count: sources.data?.sources.filter(needsAttention).length ?? 0,
      // Only what was held waits for someone; what failed is tried again by itself.
      waiting: (sources.data?.sources ?? []).filter((source) => source.state === 'held').map((source) => source.naam),
      failed: false,
    },

    { id: 'config', label: 'Koppelingen', icon: 'gear', group: 'applicatie', visible: config, ...nothing },
    { id: 'schema', label: 'Verbindingsregels', icon: 'link', group: 'applicatie', visible: config, ...nothing },
    { id: 'system', label: 'Systeem', icon: 'blocks-9', group: 'applicatie', visible: config || hasSystemPermission('database:backup'), ...nothing },

    { id: 'auditlog', label: 'Auditlog', icon: 'clock-arrow-counter-clockwise', group: 'auditlog', visible: hasPermission('audit:read'), ...nothing },
  ];

  return {
    parts: all.filter((part) => part.visible),
    counting: [requests, placements, proposals, departures, doubles].some((query) => query.isLoading),
  };
}
