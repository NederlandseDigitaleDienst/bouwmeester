import { TaskDetailModal } from '@/components/tasks/TaskDetailModal';
import { NodeDetailModal } from '@/components/nodes/NodeDetailModal';
import { OpdrachtDetailModal } from '@/components/opdrachten/OpdrachtDetailModal';
import { OpdrachtCreateModal } from '@/components/opdrachten/OpdrachtCreateModal';
import { LeadDetailPanel } from '@/components/leads/LeadDetailPanel';
import { PersonDetailModal } from '@/components/people/PersonDetailModal';
import { SamenwerkingsverbandDetailModal } from '@/components/samenwerkingsverbanden/SamenwerkingsverbandDetailModal';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { useOpdrachtCreate } from '@/contexts/OpdrachtCreateContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useSamenwerkingsverbandDetail } from '@/contexts/SamenwerkingsverbandDetailContext';
import { useSkipClosedDetails } from '@/hooks/useDetailStack';
import { useOpenedOnce } from '@/hooks/useOpenedOnce';

/**
 * The detail surfaces, mounted at first use and driven by their contexts.
 *
 * Stacking is the browser's. These are native `<dialog>` elements, so the last
 * one opened is on top by definition, including when one is re-opened from
 * underneath another.
 */
export function DetailModals() {
  const { taskDetailId, taskDetailPlacement, closeTaskDetail, taskEntries } = useTaskDetail();
  const { nodeDetailId, nodeParentLabel, nodeStartTab, backNodeDetail, closeNodeDetail, nodeEntries } = useNodeDetail();
  const { opdrachtDetailId, closeOpdrachtDetail, opdrachtEntries } = useOpdrachtDetail();
  const { leadDetailId, closeLeadDetail, leadEntries } = useLeadDetail();
  const { personDetailId, closePersonDetail, personEntries } = usePersonDetail();
  const { samenwerkingsverbandId, closeSamenwerkingsverband, samenwerkingsverbandEntries } = useSamenwerkingsverbandDetail();
  const { isOpen: opdrachtCreateOpen } = useOpdrachtCreate();
  useSkipClosedDetails([
    ...taskEntries, ...nodeEntries, ...opdrachtEntries, ...leadEntries, ...personEntries, ...samenwerkingsverbandEntries,
  ]);

  const showOpdrachtCreate = useOpenedOnce(opdrachtCreateOpen);
  const showOpdracht = useOpenedOnce(!!opdrachtDetailId);
  const showNode = useOpenedOnce(!!nodeDetailId);
  const showTask = useOpenedOnce(!!taskDetailId);
  const showPerson = useOpenedOnce(!!personDetailId);
  const showSamenwerkingsverband = useOpenedOnce(!!samenwerkingsverbandId);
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
          startTab={nodeStartTab}
          backLabel={nodeParentLabel ?? undefined}
          onBack={backNodeDetail}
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
      {showSamenwerkingsverband && (
        // Per samenwerkingsverband a new window, so a half-filled member never moves along.
        <SamenwerkingsverbandDetailModal
          key={samenwerkingsverbandId ?? 'closed'}
          id={samenwerkingsverbandId}
          onClose={closeSamenwerkingsverband}
        />
      )}
      {showPerson && (
        <PersonDetailModal personId={personDetailId} open={!!personDetailId} onClose={closePersonDetail} />
      )}
    </>
  );
}
