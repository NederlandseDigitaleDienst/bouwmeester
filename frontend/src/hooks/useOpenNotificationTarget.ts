import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';

interface NotificationTarget {
  type?: string;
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
};

/**
 * Opens what a notification is about, and returns whether there was anything
 * to open. The bell and the inbox share this: when each had its own routing,
 * requests opened from the bell and did nothing in the inbox.
 *
 * Message threads are not handled here, because each caller renders its own.
 */
export function useOpenNotificationTarget() {
  const navigate = useNavigate();
  const { openTaskDetail } = useTaskDetail();
  const { openNodeDetail } = useNodeDetail();
  const { openLeadDetail } = useLeadDetail();

  return useCallback(
    ({ type, taskId, nodeId, leadId }: NotificationTarget): boolean => {
      const page = type ? PAGE_BY_TYPE[type] : undefined;
      if (page) navigate(page);
      else if (taskId) openTaskDetail(taskId);
      else if (nodeId) openNodeDetail(nodeId);
      else if (leadId) openLeadDetail(leadId);
      else return false;
      return true;
    },
    [navigate, openTaskDetail, openNodeDetail, openLeadDetail],
  );
}
