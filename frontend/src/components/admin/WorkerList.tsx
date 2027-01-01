import type { WorkerHealth, WorkerHeartbeat } from '@/hooks/useAdmin';
import { workerName, workerText } from './workerText';

const HEALTH: Record<WorkerHealth, { icon: string; color: 'success' | 'warning' | 'critical' | 'neutral'; label: string }> = {
  healthy: { icon: 'check-mark-circle', color: 'success', label: 'Werkt' },
  stale: { icon: 'exclamation-triangle', color: 'warning', label: 'Hapert' },
  down: { icon: 'dismiss-circle', color: 'critical', label: 'Werkt niet' },
  disabled: { icon: 'minus-circle', color: 'neutral', label: 'Staat uit' },
};

/** What runs in the background, each with how it is doing. `boxed` where it does not stand in a card already. */
export function WorkerList({ workers, label, boxed = false }: { workers: WorkerHeartbeat[]; label: string; boxed?: boolean }) {
  return (
    <nldd-list {...(boxed ? { appearance: 'box-base' as const } : {})} accessible-label={label}>
      {workers.map((worker) => {
        const health = HEALTH[worker.health];
        return (
          <nldd-list-item key={worker.loop_name}>
            <nldd-text-cell min-width="80px" text={workerName(worker)} supporting-text={workerText(worker)} />
            <nldd-spacer-cell size="8" />
            <nldd-cell width="fit-content">
              <nldd-tag text={health.label} icon={health.icon} color={health.color} size="sm" />
            </nldd-cell>
          </nldd-list-item>
        );
      })}
    </nldd-list>
  );
}
