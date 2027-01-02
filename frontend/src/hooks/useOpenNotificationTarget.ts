import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';

interface NotificationTarget {
  type?: string;
  title?: string;
  taskId?: string | null;
  nodeId?: string | null;
  leadId?: string | null;
}

/** Types that are handled on a page of their own and carry no related record. */
const PAGE_BY_TYPE: Record<string, string> = {
  access_request: '/admin?tab=requests',
  placement_request: '/admin?tab=placements',
  people_left: '/admin?tab=vertrokken',
  organisatie_voorstellen: '/admin?tab=voorstellen',
  leidinggevende_klopt_niet: '/organisatie',
  placement_approved: '/organisatie',
};

/** For when the record itself is gone or was never linked. */
const PAGE_WITHOUT_RECORD: Record<string, string> = {
  opdracht_created: '/opdrachten',
  opdracht_status_changed: '/opdrachten',
};

/**
 * Everything the syncs report has the one type `sync_alert`, so the title says
 * where to go. People who left have a type of their own since 1 January 2027;
 * what was sent before that is still here under this one.
 */
function syncPage(title = ''): string {
  if (title.includes('vertrokken')) return '/admin?tab=vertrokken';
  if (/dubbel|reconciliation/i.test(title)) return '/admin?tab=reconciliation';
  if (title.includes('FCC')) return '/admin?tab=system';
  return '/admin?tab=sync-status';
}

/**
 * Opens what a notification is about, and returns whether there was anything
 * to open: a caller shows the text itself when there was not, so a click never
 * does nothing.
 *
 * Message threads are not handled here, because each caller renders its own.
 */
export function useOpenNotificationTarget() {
  const navigate = useNavigate();
  const { openTaskDetail } = useTaskDetail();
  const { openNodeDetail } = useNodeDetail();
  const { openLeadDetail } = useLeadDetail();

  return useCallback(
    ({ type, title, taskId, nodeId, leadId }: NotificationTarget): boolean => {
      const page = type === 'sync_alert' ? syncPage(title) : type && PAGE_BY_TYPE[type];
      const fallback = type && PAGE_WITHOUT_RECORD[type];
      if (page) navigate(page);
      else if (taskId) openTaskDetail(taskId);
      else if (nodeId) openNodeDetail(nodeId);
      else if (leadId) openLeadDetail(leadId);
      else if (fallback) navigate(fallback);
      else return false;
      return true;
    },
    [navigate, openTaskDetail, openNodeDetail, openLeadDetail],
  );
}
