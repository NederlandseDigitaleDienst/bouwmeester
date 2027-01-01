import { useCallback, useEffect } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { getInitiatief, getInitiatieven } from '@/api/initiatieven';
import { listLeadColumns } from '@/api/leadColumns';
import { getLead, getLeads } from '@/api/leads';
import { getNodes } from '@/api/nodes';
import { getManagedEenheden, getOrganisatieFlat, getOrganisatieTree } from '@/api/organisatie';
import { getPerson, getPersonOrganisaties } from '@/api/people';
import { getEenheidOverview, getTasks, getTasksByPerson } from '@/api/tasks';
import { useNavItems } from '@/components/layout/navItems';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { queryKeys } from '@/hooks/queryKeys';
import { LeadStage } from '@/types';

interface Wanted {
  queryKey: QueryKey;
  queryFn: () => Promise<unknown>;
}

/** What a page asks for when it opens. The same keys as the hooks it uses. */
function wantedBy(path: string, personId: string | null): Wanted[] {
  const flat = { queryKey: queryKeys.organisatie.flat(), queryFn: getOrganisatieFlat };
  switch (path) {
    case '/tasks':
      return [
        { queryKey: queryKeys.tasks.list(), queryFn: () => getTasks() },
        ...(personId ? [{ queryKey: queryKeys.tasks.byPerson(personId), queryFn: () => getTasksByPerson(personId) }] : []),
        flat,
      ];
    case '/corpus':
      return [{ queryKey: queryKeys.nodes.list(), queryFn: () => getNodes() }];
    case '/organisatie':
      return [{ queryKey: [...queryKeys.organisatie.tree(), { includeHistorisch: false }], queryFn: () => getOrganisatieTree(false) }];
    case '/eenheid-overzicht':
      return [flat];
    case '/initiatieven':
      return [{ queryKey: queryKeys.initiatieven.list(), queryFn: () => getInitiatieven() }];
    default:
      return [];
  }
}

/** Fetches what a page needs, unless it is there and fresh. */
export function usePreparePage() {
  const queryClient = useQueryClient();
  const { currentPersonId } = useCurrentPerson();
  return useCallback(
    async (path: string) => {
      await Promise.all(wantedBy(path, currentPersonId).map((query) => queryClient.prefetchQuery(query)));
      if (path !== '/eenheid-overzicht' || !currentPersonId) return;
      // This page opens on the first eenheid someone manages.
      const managed = await queryClient
        .fetchQuery({ queryKey: queryKeys.organisatie.managedBy(currentPersonId), queryFn: () => getManagedEenheden(currentPersonId) })
        .catch(() => []);
      const first = managed[0]?.id;
      if (first) await queryClient.prefetchQuery({ queryKey: queryKeys.tasks.eenheidOverview(first), queryFn: () => getEenheidOverview(first) });
    },
    [queryClient, currentPersonId],
  );
}

export function usePrepareLead() {
  const queryClient = useQueryClient();
  return useCallback(
    (id: string) => void queryClient.prefetchQuery({ queryKey: queryKeys.leads.detail(id), queryFn: () => getLead(id) }),
    [queryClient],
  );
}

/** The card of a person: what stands at the top of it. */
export function usePreparePerson() {
  const queryClient = useQueryClient();
  return useCallback(
    (id: string) => {
      void queryClient.prefetchQuery({ queryKey: queryKeys.people.detail(id), queryFn: () => getPerson(id) });
      void queryClient.prefetchQuery({ queryKey: queryKeys.people.organisaties(id, true), queryFn: () => getPersonOrganisaties(id, true) });
    },
    [queryClient],
  );
}

/** An initiatief opens on its leads, in the inbox view. */
export function usePrepareInitiatief() {
  const queryClient = useQueryClient();
  return useCallback(
    (id: string) => {
      const inbox = { stage: LeadStage.INBOX, initiatief_id: id };
      void queryClient.prefetchQuery({ queryKey: queryKeys.initiatieven.detail(id), queryFn: () => getInitiatief(id) });
      void queryClient.prefetchQuery({ queryKey: queryKeys.leadColumns.list(id), queryFn: () => listLeadColumns(id) });
      void queryClient.prefetchQuery({ queryKey: queryKeys.leads.list(inbox), queryFn: () => getLeads(inbox) });
    },
    [queryClient],
  );
}

/** Not on a connection where someone asked to be careful with data. */
const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/**
 * Once the first screen is there, fetch what the pages in the menu need, one
 * page at a time, so the first visit to each does not wait for the server. Only
 * pages this person has in the menu, and the server decides what is in the
 * answer, as it does for the page itself.
 */
export function usePreparePages() {
  const prepare = usePreparePage();
  const { navItems } = useNavItems();
  const paths = navItems.map((item) => item.to).join(' ');
  useEffect(() => {
    if (savesData()) return;
    let stopped = false;
    const timer = window.setTimeout(async () => {
      for (const path of paths.split(' ')) {
        if (stopped) return;
        await prepare(path);
      }
    }, 2500);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [prepare, paths]);
}
