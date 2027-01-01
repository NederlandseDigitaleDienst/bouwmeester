import { useMemo, useState } from 'react';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { DetailSection } from '@/components/common/DetailSection';
import { Modal } from '@/components/common/Modal';
import { TaskRows } from '@/components/tasks/TaskRows';
import { useUpdateTask } from '@/hooks/useTasks';
import { useOrganisatieFlat, useOrganisatiePersonenRecursive } from '@/hooks/useOrganisatie';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { buildPersonOptions } from '@/utils/personOptions';
import { everyoneIn, metOnderliggende } from '@/utils/mensen';
import { formatFunctie, formatOrganisatieType } from '@/types';
import type { Task } from '@/types';

const PERSON_LEVEL_TYPES = new Set(['afdeling', 'dienst', 'bureau', 'cluster', 'team']);

interface UnassignedTasksSectionProps {
  noUnitTasks: Task[];
  noUnitCount: number;
  noPersonTasks: Task[];
  noPersonCount: number;
  eenheidType: string;
  selectedEenheidId: string;
}

/** Who takes it: each choice is saved at once. */
function Toewijzen({ task, metPersoon, selectedEenheidId, personOptions, onClose }: {
  task: Task;
  metPersoon: boolean;
  selectedEenheidId: string;
  personOptions: SelectOption[];
  onClose: () => void;
}) {
  const updateTask = useUpdateTask();
  const { data: eenheden } = useOrganisatieFlat();
  // The task leaves the list as soon as it has an eenheid, so the window remembers what was chosen.
  const [gekozen, setGekozen] = useState({
    organisatie_eenheid_id: task.organisatie_eenheid_id ?? '',
    assignee_id: task.assignee_id ?? '',
  });
  const kies = (keuze: Partial<typeof gekozen>) => {
    setGekozen((nu) => ({ ...nu, ...keuze }));
    updateTask.mutate({
      id: task.id,
      data: Object.fromEntries(Object.entries(keuze).map(([veld, waarde]) => [veld, waarde || null])),
    });
  };

  const eenheidOptions: SelectOption[] = useMemo(() => {
    const all = eenheden ?? [];
    const onder = metOnderliggende(all, selectedEenheidId);
    return [
      { value: '', label: 'Geen' },
      ...all
        .filter((e) => onder.has(e.id))
        .map((e) => ({ value: e.id, label: e.naam, description: formatOrganisatieType(e.type) })),
    ];
  }, [eenheden, selectedEenheidId]);

  return (
    <Modal open onClose={onClose} title="Taak toewijzen" entityLabel={task.title} placement="right" size="sm" dismissText="Klaar">
      <nldd-container gap="16">
        <CreatableSelect
          label="Eenheid"
          value={gekozen.organisatie_eenheid_id}
          onChange={(organisatie_eenheid_id) => kies({ organisatie_eenheid_id })}
          options={eenheidOptions}
          placeholder="Kies een eenheid..."
          hideOptional
        />
        {metPersoon && (
          <CreatableSelect
            label="Verantwoordelijke"
            value={gekozen.assignee_id}
            onChange={(assignee_id) => kies({ assignee_id })}
            options={personOptions}
            placeholder="Kies een persoon..."
            hideOptional
          />
        )}
      </nldd-container>
    </Modal>
  );
}

/** One kind of unassigned tasks; the API gives the first ones and says how many there are. */
function Groep({ titel, tasks, count, onToewijzen }: { titel: string; tasks: Task[]; count: number; onToewijzen: (task: Task) => void }) {
  const { openTaskDetail } = useTaskDetail();
  if (count === 0) return null;
  return (
    <DetailSection title={titel} count={count}>
      <TaskRows
        tasks={tasks}
        label={titel}
        onOpen={(t) => openTaskDetail(t.id)}
        knop={(t) => ({ tekst: 'Toewijzen', icon: 'person', onClick: () => onToewijzen(t) })}
      />
      {count > tasks.length && (
        <nldd-text size="sm" color="secondary"><p>En nog {count - tasks.length} meer.</p></nldd-text>
      )}
    </DetailSection>
  );
}

export function UnassignedTasksSection({
  noUnitTasks,
  noUnitCount,
  noPersonTasks,
  noPersonCount,
  eenheidType,
  selectedEenheidId,
}: UnassignedTasksSectionProps) {
  const [toewijzen, setToewijzen] = useState<{ task: Task; metPersoon: boolean } | null>(null);
  const { currentPerson } = useCurrentPerson();
  const { data: personenGroup } = useOrganisatiePersonenRecursive(selectedEenheidId || null);

  const personOptions: SelectOption[] = useMemo(() => {
    if (!personenGroup) return [];
    return buildPersonOptions([...everyoneIn(personenGroup).values()], currentPerson, (p) => ({
      value: p.id,
      label: p.naam,
      description: formatFunctie(p.functie),
    }));
  }, [personenGroup, currentPerson]);

  const persoonlijk = PERSON_LEVEL_TYPES.has(eenheidType);
  // The window stays until someone closes it, also when its task was the last one.
  if (noUnitCount + (persoonlijk ? noPersonCount : 0) === 0 && !toewijzen) return null;

  return (
    <nldd-container gap="16">
      <nldd-title size="display-5"><h2>Nog niet toegewezen</h2></nldd-title>
      <Groep titel="Zonder eenheid" tasks={noUnitTasks} count={noUnitCount} onToewijzen={(task) => setToewijzen({ task, metPersoon: false })} />
      {persoonlijk && (
        <Groep titel="Zonder verantwoordelijke" tasks={noPersonTasks} count={noPersonCount} onToewijzen={(task) => setToewijzen({ task, metPersoon: true })} />
      )}
      {toewijzen && (
        <Toewijzen {...toewijzen} selectedEenheidId={selectedEenheidId} personOptions={personOptions} onClose={() => setToewijzen(null)} />
      )}
    </nldd-container>
  );
}
