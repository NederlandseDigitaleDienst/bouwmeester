import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { useSamenwerkingsverbandDetail } from '@/contexts/SamenwerkingsverbandDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { casusPath, initiatiefPath, INITIATIEVEN_PATH, vraagPath } from '@/utils/initiatiefRoutes';
import { askBeforeLeaving } from '@/utils/leaving';
import { eenheidPath } from '@/utils/navigation';

/** Anything one can click through to. */
export type DingSoort =
  | 'taak' | 'node' | 'lead' | 'opdracht' | 'persoon' | 'samenwerkingsverband'
  | 'initiatief' | 'casus' | 'vraag' | 'eenheid';

export interface Ding {
  soort: DingSoort;
  id: string;
  /** Where a casus or a vraag lives. Without it the overview of initiatieven opens. */
  initiatief_id?: string | null;
}

/** Go to a page from a window: the windows close, also when it is the page under them. Text that is not saved is asked about first. */
export function useGaNaar() {
  const navigate = useNavigate();
  return useCallback((path: string) => askBeforeLeaving(() => navigate(path, { state: { closeDetails: true } })), [navigate]);
}

/**
 * Opens a thing the way it opens everywhere: in its window, or on its page.
 * `isOpen` tells whether its window is open now, possibly under this one, and
 * `anyOpen` whether there is a window at all.
 */
export function useOpenDing() {
  const gaNaar = useGaNaar();
  const { openTaskDetail, taskDetailId } = useTaskDetail();
  const { openNodeDetail, nodeDetailId } = useNodeDetail();
  const { openLeadDetail, leadDetailId } = useLeadDetail();
  const { openOpdrachtDetail, opdrachtDetailId } = useOpdrachtDetail();
  const { openPersonDetail, personDetailId } = usePersonDetail();
  const { openSamenwerkingsverband, samenwerkingsverbandId } = useSamenwerkingsverbandDetail();

  const open = ({ soort, id, initiatief_id }: Ding, parentLabel?: string) => {
    switch (soort) {
      case 'taak': return openTaskDetail(id, parentLabel);
      case 'node': return openNodeDetail(id, parentLabel);
      case 'lead': return openLeadDetail(id);
      case 'opdracht': return openOpdrachtDetail(id, parentLabel);
      case 'persoon': return openPersonDetail(id);
      case 'samenwerkingsverband': return openSamenwerkingsverband(id);
      case 'initiatief': return gaNaar(initiatiefPath(id));
      case 'casus': return gaNaar(initiatief_id ? casusPath(initiatief_id, id) : INITIATIEVEN_PATH);
      case 'vraag': return gaNaar(initiatief_id ? vraagPath(initiatief_id, id) : INITIATIEVEN_PATH);
      case 'eenheid': return gaNaar(eenheidPath(id));
    }
  };
  const windows: Partial<Record<DingSoort, string | null>> = {
    taak: taskDetailId,
    node: nodeDetailId,
    lead: leadDetailId,
    opdracht: opdrachtDetailId,
    persoon: personDetailId,
    samenwerkingsverband: samenwerkingsverbandId,
  };
  const isOpen = ({ soort, id }: Ding) => windows[soort] === id;
  const anyOpen = Object.values(windows).some(Boolean);
  return { open, isOpen, anyOpen };
}
