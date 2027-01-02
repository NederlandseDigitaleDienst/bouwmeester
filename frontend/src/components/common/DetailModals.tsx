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
import { openForms, useSkipClosedDetails, type DetailEntry } from '@/hooks/useDetailStack';
import { useLocation, useNavigate } from 'react-router-dom';
import { idOf, PreviousWindowContext, titleOf, type PreviousWindow } from './vorigVenster';
import { useKolom } from '@/hooks/useKolom';
import { useOpenedOnce } from '@/hooks/useOpenedOnce';

/** A page that keeps its own open window in the address, and the key it does that with. */
const WINDOW_IN_URL: Record<string, string> = { '/organisatie': 'eenheid', '/people': 'person', '/parlementair': 'item' };

/** What lies under the top window: the detail opened before it, or the one in the address. */
function usePreviousWindow(entries: DetailEntry<unknown>[], closers: (() => void)[]): PreviousWindow | null {
  const navigate = useNavigate();
  const kolom = useKolom();
  const { pathname, search } = useLocation();
  const [below, top] = [...entries].sort((a, b) => a.depth - b.depth).slice(-2);
  const last = top ?? below;
  if (!last || last.depth === 0) return null;
  const params = new URLSearchParams(search);
  const key = WINDOW_IN_URL[pathname] ?? (/^\/initiatieven\/[^/]+\/beleid$/.test(pathname) ? 'stuk' : undefined);
  // In a column it is not under this window but beside the list, and it stays.
  const inUrl = key && !kolom ? params.get(key) : null;
  const id = top ? idOf(below.item) : inUrl;
  const title = id && titleOf(id);
  if (!title) return null;
  return {
    for: idOf(last.item),
    title,
    back: () => navigate(-1),
    closeAll: () => {
      // Something half filled in below this one stays, with the window it is in.
      const unfinished = [...openForms].some((form) => form.path === pathname && form.depth <= last.depth);
      if (unfinished) {
        navigate(-1);
        return;
      }
      closers.forEach((close) => close());
      if (!inUrl) return;
      params.delete(key);
      navigate({ pathname, search: params.toString() }, { replace: true });
    },
  };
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
  const { nodeDetailId, nodeParentLabel, nodeStartTab, backNodeDetail, closeNodeDetail, nodeEntries } = useNodeDetail();
  const { opdrachtDetailId, closeOpdrachtDetail, opdrachtEntries } = useOpdrachtDetail();
  const { leadDetailId, closeLeadDetail, leadEntries } = useLeadDetail();
  const { personDetailId, closePersonDetail, personEntries } = usePersonDetail();
  const { samenwerkingsverbandId, closeSamenwerkingsverband, samenwerkingsverbandEntries } = useSamenwerkingsverbandDetail();
  const { isOpen: opdrachtCreateOpen } = useOpdrachtCreate();
  const entries = [
    ...taskEntries, ...nodeEntries, ...opdrachtEntries, ...leadEntries, ...personEntries, ...samenwerkingsverbandEntries,
  ];
  useSkipClosedDetails(entries);
  const previous = usePreviousWindow(entries, [
    closeTaskDetail, closeNodeDetail, closeOpdrachtDetail, closeLeadDetail, closePersonDetail, closeSamenwerkingsverband,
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
    <PreviousWindowContext.Provider value={previous}>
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
    </PreviousWindowContext.Provider>
  );
}
