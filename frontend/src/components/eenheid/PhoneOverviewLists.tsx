import { useState } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useTasksByPerson } from '@/hooks/useTasks';
import {
  formatOrganisatieType,
  TASK_STATUS_LABELS,
  type EenheidPersonTaskStats,
  type EenheidSubeenheidStats,
} from '@/types';
import { formatDateShort } from '@/utils/dates';

type Counts = Pick<EenheidPersonTaskStats, 'open_count' | 'in_progress_count' | 'done_count'>;

function countsText(c: Counts): string {
  return `${c.open_count} open · ${c.in_progress_count} in uitvoering · ${c.done_count} afgerond`;
}

/** The end of a row: how many tasks are overdue, and that the row opens. */
function RowEnd({ overdue }: { overdue: number }) {
  return (
    <>
      {overdue > 0 && (
        <nldd-cell width="fit-content">
          <nldd-tag size="sm" color="critical" text={`${overdue} verlopen`} />
        </nldd-cell>
      )}
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </>
  );
}

/** What one person has to do, beside the overview. */
export function PersonTasksSheet({ person, onClose }: { person: EenheidPersonTaskStats; onClose: () => void }) {
  const { data: tasks, isLoading } = useTasksByPerson(person.person_id);
  const { openTaskDetail } = useTaskDetail();
  return (
    <Modal open onClose={onClose} title={person.person_naam} entityLabel="Taken" placement="right">
      {isLoading ? (
        <LoadingSpinner padding="16" />
      ) : !tasks?.length ? (
        <EmptyState icon="check-list" title="Geen taken gevonden" />
      ) : (
        <nldd-list appearance="box-tinted" dividers="always" accessible-label={`Taken van ${person.person_naam}`}>
          {tasks.map((task) => (
            <NlddListItemButton key={task.id} onClick={() => openTaskDetail(task.id)}>
              <nldd-text-cell
                text={task.title}
                supporting-text={[
                  TASK_STATUS_LABELS[task.status],
                  task.due_date && formatDateShort(task.due_date),
                ].filter(Boolean).join(' · ')}
              />
              <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
            </NlddListItemButton>
          ))}
        </nldd-list>
      )}
    </Modal>
  );
}

/** Tasks per person on a phone; a row opens that person's tasks. */
export function PersonTasksList({ people }: { people: EenheidPersonTaskStats[] }) {
  const [selected, setSelected] = useState<EenheidPersonTaskStats | null>(null);
  return (
    <>
      <nldd-list appearance="box-base" dividers="always" accessible-label="Taken per persoon">
        {people.map((person) => (
          <NlddListItemButton key={person.person_id} onClick={() => setSelected(person)}>
            <nldd-text-cell text={person.person_naam} supporting-text={countsText(person)} />
            <RowEnd overdue={person.overdue_count} />
          </NlddListItemButton>
        ))}
      </nldd-list>
      {selected && <PersonTasksSheet person={selected} onClose={() => setSelected(null)} />}
    </>
  );
}

/** The units below the chosen one on a phone; a row moves on to that unit. */
export function SubeenheidList({
  subeenheden,
  onSelect,
}: {
  subeenheden: EenheidSubeenheidStats[];
  onSelect: (eenheidId: string) => void;
}) {
  return (
    <nldd-list appearance="box-base" dividers="always" accessible-label="Subeenheden">
      {subeenheden.map((sub) => (
        <NlddListItemButton key={sub.eenheid_id} onClick={() => onSelect(sub.eenheid_id)}>
          <nldd-text-cell
            overline={formatOrganisatieType(sub.eenheid_type)}
            text={sub.eenheid_naam}
            supporting-text={countsText(sub)}
          />
          <RowEnd overdue={sub.overdue_count} />
        </NlddListItemButton>
      ))}
    </nldd-list>
  );
}
