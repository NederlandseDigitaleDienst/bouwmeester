import { useCallback, useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { getInitiatief, getInitiatiefPersonen, getInitiatieven } from '@/api/initiatieven';
import { listLeadColumns } from '@/api/leadColumns';
import { getLead, getLeads } from '@/api/leads';
import { getNodes } from '@/api/nodes';
import { getOpdrachten } from '@/api/opdrachten';
import { getOrganisatieFlat, getOrganisatieTree } from '@/api/organisatie';
import { getPeople, getPerson, getPersonOrganisaties } from '@/api/people';
import { getTasks, getTasksByPerson } from '@/api/tasks';
import { useNavItems } from '@/components/layout/navItems';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { onderwerpenQuery, stukkenQuery } from '@/hooks/useInitiatiefBeleid';
import { queryKeys } from '@/hooks/queryKeys';
import { initiatiefUpdatesQuery, klaarOmTeDelenQuery, vrijgegevenVragenQuery } from '@/hooks/useInitiatieven';
import { leadMetricsQuery } from '@/hooks/useLeads';
import { mijnOrganisatiesQuery } from '@/hooks/useOrganisatie';
import { useOrganisatieWeergaven } from '@/hooks/useOrganisatieWeergaven';
import { parlementairItemsQuery } from '@/hooks/useParlementair';
import { mijnKringenQuery, smoelenboekQuery } from '@/hooks/useSmoelenboek';
import { stakeholderAssessmentsQuery } from '@/hooks/useStakeholderAssessments';
import { NodeType } from '@/types';
import type { InitiatiefTab } from '@/utils/initiatiefRoutes';

type Prepare = (client: QueryClient, personId: string | null) => Promise<unknown>;

const flat = { queryKey: queryKeys.organisatie.flat(), queryFn: getOrganisatieFlat };
const people = { queryKey: queryKeys.people.all, queryFn: getPeople };

/** What a page asks for when it opens. The same keys as the hooks it uses. */
const PAGES: Record<string, Prepare> = {
  '/tasks': (client, personId) =>
    Promise.all([
      client.prefetchQuery({ queryKey: queryKeys.tasks.list(), queryFn: () => getTasks() }),
      personId && client.prefetchQuery({ queryKey: queryKeys.tasks.byPerson(personId), queryFn: () => getTasksByPerson(personId) }),
      client.prefetchQuery(flat),
      client.prefetchQuery(people),
    ]),
  '/initiatieven': (client) => client.prefetchQuery({ queryKey: queryKeys.initiatieven.list(), queryFn: () => getInitiatieven() }),
  '/corpus': (client) => client.prefetchQuery({ queryKey: queryKeys.nodes.list(), queryFn: () => getNodes() }),
  '/parlementair': (client) => client.prefetchInfiniteQuery(parlementairItemsQuery({ status: 'nieuw' })),
  '/opdrachten': (client) =>
    Promise.all([
      client.prefetchQuery({ queryKey: queryKeys.opdrachten.list({}), queryFn: () => getOpdrachten({}) }),
      client.prefetchQuery({
        queryKey: queryKeys.nodes.list(NodeType.INSTRUMENT, undefined, 500),
        queryFn: () => getNodes(NodeType.INSTRUMENT, undefined, 500),
      }),
      client.prefetchQuery(flat),
      client.prefetchQuery(people),
    ]),
  '/organisatie': (client, personId) =>
    Promise.all([
      client.prefetchQuery({ queryKey: [...queryKeys.organisatie.tree(), { includeHistorisch: false }], queryFn: () => getOrganisatieTree(false) }),
      personId && client.prefetchQuery(mijnKringenQuery),
      personId && client.prefetchQuery(mijnOrganisatiesQuery),
      personId && client.prefetchQuery({ queryKey: queryKeys.people.organisaties(personId, true), queryFn: () => getPersonOrganisaties(personId, true) }),
    ]),
  '/people': async (client, personId) => {
    if (!personId) return;
    // Who is in no circle starts with other people than those of the smoelenboek.
    const kringen = await client.fetchQuery(mijnKringenQuery).catch(() => []);
    if (kringen.length > 0) await client.prefetchQuery(smoelenboekQuery());
  },
};

/** Fetches what a page needs, unless it is there and fresh. */
export function usePreparePage() {
  const queryClient = useQueryClient();
  const { currentPersonId } = useCurrentPerson();
  return useCallback(async (path: string) => void (await PAGES[path]?.(queryClient, currentPersonId)), [queryClient, currentPersonId]);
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

/** An initiatief opens on its leads, as a list. */
export function usePrepareInitiatief() {
  const queryClient = useQueryClient();
  return useCallback(
    (id: string) => {
      const leads = { initiatief_id: id };
      void queryClient.prefetchQuery({ queryKey: queryKeys.initiatieven.detail(id), queryFn: () => getInitiatief(id) });
      void queryClient.prefetchQuery({ queryKey: queryKeys.leadColumns.list(id), queryFn: () => listLeadColumns(id) });
      void queryClient.prefetchQuery({ queryKey: queryKeys.leads.list(leads), queryFn: () => getLeads(leads) });
      void queryClient.prefetchQuery(leadMetricsQuery(id));
    },
    [queryClient],
  );
}

/** The other tabs of an initiatief that wait for the server. */
export function usePrepareInitiatiefTab(id: string | undefined) {
  const queryClient = useQueryClient();
  return useCallback(
    (tab: InitiatiefTab) => {
      if (!id) return;
      if (tab === 'updates') {
        void queryClient.prefetchQuery(initiatiefUpdatesQuery(id));
        void queryClient.prefetchQuery(vrijgegevenVragenQuery(id));
        void queryClient.prefetchQuery(klaarOmTeDelenQuery(id));
      } else if (tab === 'mensen') {
        void queryClient.prefetchQuery({ queryKey: queryKeys.initiatieven.personen(id), queryFn: () => getInitiatiefPersonen(id) });
        void queryClient.prefetchQuery(stakeholderAssessmentsQuery('initiatief', id));
      } else if (tab === 'beleid') {
        void queryClient.prefetchQuery(onderwerpenQuery(id));
        void queryClient.prefetchQuery(stukkenQuery(id));
      }
    },
    [queryClient, id],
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
  const { weergaven } = useOrganisatieWeergaven();
  const paths = [...new Set([...navItems.map((item) => item.to), ...weergaven.map((w) => w.value)])].join(' ');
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
