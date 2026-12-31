import { useState } from 'react';
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal';
import { NodeDetailModal } from '@/components/nodes/NodeDetailModal';
import { OpdrachtDetailModal } from '@/components/opdrachten/OpdrachtDetailModal';
import { OpdrachtCreateModal } from '@/components/opdrachten/OpdrachtCreateModal';
import { LeadDetailPanel } from '@/components/leads/LeadDetailPanel';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { useOpdrachtCreate } from '@/contexts/OpdrachtCreateContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useSkipClosedDetails } from '@/hooks/useDetailStack';

/**
 * True from the first time `open` is, and it stays true.
 *
 * A closed modal still runs its queries: together these loaded the whole
 * corpus, the organisation and the initiatieven on every page start, in front
 * of what the page itself was asking for. Mounted at first use and kept after
 * that, so closing still animates.
 */
function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

/**
 * The detail surfaces, mounted at first use and driven by their contexts.
 *
 * Stacking is the browser's. These are native `<dialog>` elements, so the last
 * one opened is on top by definition, including when one is re-opened from
 * underneath another.
 */
export function DetailModals() {
  const { taskDetailId, taskDetailPlacement, closeTaskDetail, taskEntries } = useTaskDetail();
  const { nodeDetailId, closeNodeDetail, nodeEntries } = useNodeDetail();
  const { opdrachtDetailId, closeOpdrachtDetail, opdrachtEntries } = useOpdrachtDetail();
  const { leadDetailId, closeLeadDetail, leadEntries } = useLeadDetail();
  const { isOpen: opdrachtCreateOpen } = useOpdrachtCreate();
  useSkipClosedDetails([...taskEntries, ...nodeEntries, ...opdrachtEntries, ...leadEntries]);

  const showOpdrachtCreate = useOpenedOnce(opdrachtCreateOpen);
  const showOpdracht = useOpenedOnce(!!opdrachtDetailId);
  const showNode = useOpenedOnce(!!nodeDetailId);
  const showTask = useOpenedOnce(!!taskDetailId);
  const showLead = useOpenedOnce(!!leadDetailId);

  // No stacking order is computed here. `nldd-window` is a native `<dialog>`,
  // so the browser's top layer decides: the last one opened is on top, by
  // definition.

  return (
    <>
      {showOpdrachtCreate && <OpdrachtCreateModal />}
      {showOpdracht && (
        <OpdrachtDetailModal
          opdrachtId={opdrachtDetailId}
          open={!!opdrachtDetailId}
          onClose={closeOpdrachtDetail}
        />
      )}
      {showNode && (
        <NodeDetailModal
          nodeId={nodeDetailId}
          open={!!nodeDetailId}
          onClose={closeNodeDetail}
        />
      )}
      {showTask && (
        <TaskDetailModal
          taskId={taskDetailId}
          open={!!taskDetailId}
          onClose={closeTaskDetail}
          placement={taskDetailPlacement}
        />
      )}
      {showLead && (
        // Per lead a new panel: a half-edited form never moves to another lead.
        <LeadDetailPanel
          key={leadDetailId ?? 'closed'}
          leadId={leadDetailId}
          open={!!leadDetailId}
          onClose={closeLeadDetail}
        />
      )}
    </>
  );
}
