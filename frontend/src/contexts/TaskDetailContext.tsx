import { createContext, useCallback, useContext, useState } from 'react';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';
import { useLinkedDetail } from '@/hooks/useLinkedDetail';

/** De kant waar het taakdetail opent, om een kaartje in beeld te houden. `center`: geen voorkeur, dus rechts. */
export type TaskDetailPlacement = 'center' | 'left' | 'right';

interface TaskDetailContextValue {
  openTaskDetail: (taskId: string, parentLabel?: string, placement?: TaskDetailPlacement) => void;
  taskDetailPlacement: TaskDetailPlacement;
  taskDetailId: string | null;
  taskParentLabel: string | null;
  closeTaskDetail: () => void;
  /** Every open one, with its history entry. */
  taskEntries: DetailEntry<unknown>[];
}

const TaskDetailContext = createContext<TaskDetailContextValue | null>(null);

/** No-op fallback for read-only / public contexts (e.g. /c/:slug page) where
 *  the provider isn't mounted but a child component (RichTextDisplay) still
 *  calls the hook. */
const NOOP_TASK_DETAIL: TaskDetailContextValue = {
  openTaskDetail: () => {},
  taskDetailId: null,
  taskDetailPlacement: 'center',
  taskParentLabel: null,
  closeTaskDetail: () => {},
  taskEntries: [],
};

export function useTaskDetail() {
  return useContext(TaskDetailContext) ?? NOOP_TASK_DETAIL;
}

const PARAMS = { '/tasks': 'task' };

export function TaskDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open, arriveWith, close: closeTaskDetail } = useDetailStack<{
    id: string;
    label?: string;
    placement: TaskDetailPlacement;
  }>();
  const openTaskDetail = useCallback(
    (id: string, label?: string, where?: TaskDetailPlacement) => open({ id, label, placement: where ?? 'center' }),
    [open],
  );
  // The last one stays for as long as the window takes to close: another
  // placement is another element, and that would cut the animation short.
  const [placement, setPlacement] = useState<TaskDetailPlacement>('center');
  if (top && top.item.placement !== placement) setPlacement(top.item.placement);

  useLinkedDetail(PARAMS, (id) => arriveWith({ id, placement: 'center' }));

  return (
    <TaskDetailContext.Provider
      value={{
        openTaskDetail,
        taskDetailId: top?.item.id ?? null,
        taskDetailPlacement: top?.item.placement ?? placement,
        taskParentLabel: top?.item.label ?? null,
        closeTaskDetail,
        taskEntries: stack,
      }}
    >
      {children}
    </TaskDetailContext.Provider>
  );
}
