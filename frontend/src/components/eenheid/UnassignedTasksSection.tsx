import { useMemo, useRef, useState, type ReactNode } from 'react';
import { InDelen } from '@/components/common/InDelen';
import { Badge } from '@/components/common/Badge';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { Icon } from '@/components/nldd/Icon';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useUpdateTask } from '@/hooks/useTasks';
import { useOrganisatieFlat, useOrganisatiePersonenRecursive } from '@/hooks/useOrganisatie';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { buildPersonOptions } from '@/utils/personOptions';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { isOverdue as checkOverdue, formatDateShort } from '@/utils/dates';
import {
  TASK_PRIORITY_LABELS,
  TASK_PRIORITY_COLORS,
  formatOrganisatieType,
} from '@/types';
import type { Task, Person, OrganisatieEenheidPersonenGroup } from '@/types';
import { formatFunctie } from '@/types';
import type { SelectOption } from '@/components/common/CreatableSelect';

const PERSON_LEVEL_TYPES = new Set(['afdeling', 'dienst', 'bureau', 'cluster', 'team']);

function flattenPersonenGroup(group: OrganisatieEenheidPersonenGroup): Person[] {
  const people = [...group.personen];
  for (const child of group.children) {
    people.push(...flattenPersonenGroup(child));
  }
  return people;
}

function getDescendantIds(allUnits: { id: string; parent_id?: string | null }[], parentId: string): Set<string> {
  const descendants = new Set<string>();
  const queue = [parentId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const u of allUnits) {
      if (u.parent_id === current && !descendants.has(u.id)) {
        descendants.add(u.id);
        queue.push(u.id);
      }
    }
  }
  return descendants;
}

interface UnassignedTasksSectionProps {
  noUnitTasks: Task[];
  noUnitCount: number;
  noPersonTasks: Task[];
  noPersonCount: number;
  eenheidType: string;
  selectedEenheidId: string;
}

interface DisclosureHeaderProps {
  icon: string;
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
}

/**
 * A section header that opens/closes a group of rows below it. This is the
 * disclosure-row shape from the list-with-rows pattern (a `button` row with
 * cells), not `NlddButton`: that wrapper's children only reach the button's
 * `text` slot, which cannot hold a chevron + icon + label + count tag — it
 * has no default slot for arbitrary content.
 */
function DisclosureHeader({ icon, label, count, open, onToggle }: DisclosureHeaderProps) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onToggle);

  return (
    <nldd-list-item ref={ref} button expanded={orUndef(open)}>
      <nldd-icon-cell icon={open ? 'chevron-down' : 'chevron-right'} size="16" />
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon={icon} size="16" />
      <nldd-spacer-cell size="8" />
      {/* nldd-text-cell has no weight attribute; **bold** in `text` is how the
          cell expresses inline emphasis. */}
      <nldd-text-cell text={`**${label}**`} color="secondary" width="fit-content" />
      <nldd-spacer-cell size="8" />
      <nldd-cell>
        <nldd-tag text={String(count)} color="warning" size="sm" />
      </nldd-cell>
    </nldd-list-item>
  );
}

function TaskRow({ task, showPersonAssign, selectedEenheidId, personOptions }: { task: Task; showPersonAssign: boolean; selectedEenheidId: string; personOptions: SelectOption[] }) {
  const { openTaskDetail } = useTaskDetail();
  const updateTask = useUpdateTask();
  const { data: eenheden } = useOrganisatieFlat();

  const isOverdue = task.due_date && checkOverdue(task.due_date);

  const eenheidOptions: SelectOption[] = useMemo(() => {
    const all = eenheden ?? [];
    const descendantIds = selectedEenheidId ? getDescendantIds(all, selectedEenheidId) : new Set<string>();
    const filtered = selectedEenheidId
      ? all.filter((e) => descendantIds.has(e.id))
      : all;
    return [
      { value: '', label: 'Geen' },
      ...filtered.map((e) => ({
        value: e.id,
        label: e.naam,
        description: formatOrganisatieType(e.type),
      })),
    ];
  }, [eenheden, selectedEenheidId]);

  const handleUnitChange = (value: string) => {
    updateTask.mutate({
      id: task.id,
      data: { organisatie_eenheid_id: value || null },
    });
  };

  const handlePersonChange = (value: string) => {
    updateTask.mutate({
      id: task.id,
      data: { assignee_id: value || null },
    });
  };

  const isPhone = useIsPhone();
  const [assigning, setAssigning] = useState(false);
  const titleRef = useRef<HTMLElement>(null);
  useNlddEvent(titleRef, 'click', isPhone ? undefined : () => openTaskDetail(task.id));

  const unitSelect = (
    <CreatableSelect
      label={isPhone ? 'Eenheid' : undefined}
      value={task.organisatie_eenheid_id ?? ''}
      onChange={handleUnitChange}
      options={eenheidOptions}
      placeholder="Eenheid..."
    />
  );
  const personSelect = showPersonAssign && (
    <CreatableSelect
      label={isPhone ? 'Persoon' : undefined}
      value={task.assignee_id ?? ''}
      onChange={handlePersonChange}
      options={personOptions}
      placeholder="Persoon..."
    />
  );

  if (isPhone) {
    const meta = [
      TASK_PRIORITY_LABELS[task.priority],
      task.due_date && `${isOverdue ? 'te laat, was' : 'voor'} ${formatDateShort(task.due_date)}`,
    ].filter(Boolean);
    return (
      <>
        <NlddListItemButton onClick={() => setAssigning(true)}>
          <nldd-text-cell text={task.title} supporting-text={meta.join(' · ')} />
          <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
        </NlddListItemButton>
        <Modal
          open={assigning}
          onClose={() => setAssigning(false)}
          title="Taak toewijzen"
          entityLabel={task.title}
          placement="right"
          dismissText="Klaar"
        >
          <nldd-container gap="16">
            {unitSelect}
            {personSelect}
            <NlddButton
              variant="secondary"
              width="full"
              text="Taak openen"
              onClick={() => {
                setAssigning(false);
                openTaskDetail(task.id);
              }}
            />
          </nldd-container>
        </Modal>
      </>
    );
  }

  return (
    <nldd-container layout="wrap" gap="8" vertical-alignment="center" padding-inline="16" padding-block="8">
      <nldd-container grow width="fit-content" min-width="240px" gap="4">
        {/* nldd-button rather than the NlddButton wrapper: this needs
            width="full" + left alignment, which the wrapper does not expose.

            `single-line` because a task title is a sentence, and without it
            the label wraps. */}
        <nldd-button
          ref={titleRef}
          text={task.title}
          appearance="neutral-transparent"
          size="sm"
          width="full"
          single-line
          horizontal-alignment="left"
        />
        <nldd-container layout="row" gap="8" vertical-alignment="center" padding-inline="8">
          {(task.priority === 'hoog' || task.priority === 'kritiek') && (
            <Badge color={TASK_PRIORITY_COLORS[task.priority]} dot>
              {TASK_PRIORITY_LABELS[task.priority]}
            </Badge>
          )}
          {task.due_date && (
            <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
              <Icon name="clock" size="xs" />
              <nldd-text size="xs" color={isOverdue ? 'critical' : 'secondary'} weight={isOverdue ? 'bold' : 'regular'}>
                <p>{formatDateShort(task.due_date)}</p>
              </nldd-text>
            </nldd-container>
          )}
        </nldd-container>
      </nldd-container>
      <nldd-container width="224px">{unitSelect}</nldd-container>
      {personSelect && <nldd-container width="224px">{personSelect}</nldd-container>}
    </nldd-container>
  );
}

/** The tasks of one group: a list on a phone, where every task is a row. */
function TaskRows({ children }: { children: ReactNode }) {
  const isPhone = useIsPhone();
  if (!isPhone) return <>{children}</>;
  return (
    <nldd-container padding-inline="16">
      <nldd-list dividers="always" accessible-label="Taken zonder toewijzing">{children}</nldd-list>
    </nldd-container>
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
  const [noUnitOpen, setNoUnitOpen] = useState(true);
  const [noPersonOpen, setNoPersonOpen] = useState(true);
  const { currentPerson } = useCurrentPerson();
  const { data: personenGroup } = useOrganisatiePersonenRecursive(selectedEenheidId || null);

  const personOptions: SelectOption[] = useMemo(() => {
    if (!personenGroup) return [];
    const people = flattenPersonenGroup(personenGroup);
    const seen = new Set<string>();
    const unique = people.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
    return buildPersonOptions(unique, currentPerson, (p) => ({
      value: p.id,
      label: p.naam,
      description: formatFunctie(p.functie),
    }));
  }, [personenGroup, currentPerson]);

  const isPersonLevel = PERSON_LEVEL_TYPES.has(eenheidType);
  const showNoPersonSection = isPersonLevel;
  const totalCount = noUnitCount + (showNoPersonSection ? noPersonCount : 0);
  if (totalCount === 0) return null;

  return (
    <nldd-container gap="12">
      <nldd-container gap="2">
        <nldd-title size="display-5"><h2>Onverdeeld</h2></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>{totalCount} {totalCount === 1 ? 'taak' : 'taken'} zonder toewijzing</p>
        </nldd-text>
      </nldd-container>
      <nldd-card>
        {/* No unit section */}
        {noUnitCount > 0 && (
          <nldd-container padding-block="8">
            <nldd-container padding-inline="16">
              <DisclosureHeader
                icon="apartment-building"
                label="Geen eenheid"
                count={noUnitCount}
                open={noUnitOpen}
                onToggle={() => setNoUnitOpen(!noUnitOpen)}
              />
            </nldd-container>
            {noUnitOpen && (
              <nldd-container>
                <InDelen rows={noUnitTasks} wat="taken">
                  {(shown) => (
                    <TaskRows>
                      {shown.map((task) => (
                        <TaskRow key={task.id} task={task} showPersonAssign={false} selectedEenheidId={selectedEenheidId} personOptions={personOptions} />
                      ))}
                    </TaskRows>
                  )}
                </InDelen>
                {noUnitCount > noUnitTasks.length && (
                  <nldd-container padding="20" padding-block="8">
                    <nldd-text size="xs" color="secondary">
                      <p>En nog {noUnitCount - noUnitTasks.length} meer...</p>
                    </nldd-text>
                  </nldd-container>
                )}
              </nldd-container>
            )}
          </nldd-container>
        )}

        {/* No person section — only at afdeling/team level */}
        {showNoPersonSection && noPersonCount > 0 && (
          <nldd-container padding-block="8">
            {noUnitCount > 0 && <nldd-divider />}
            <nldd-container padding-inline="16">
              <DisclosureHeader
                icon="person"
                label="Geen persoon"
                count={noPersonCount}
                open={noPersonOpen}
                onToggle={() => setNoPersonOpen(!noPersonOpen)}
              />
            </nldd-container>
            {noPersonOpen && (
              <nldd-container>
                <InDelen rows={noPersonTasks} wat="taken">
                  {(shown) => (
                    <TaskRows>
                      {shown.map((task) => (
                        <TaskRow key={task.id} task={task} showPersonAssign={isPersonLevel} selectedEenheidId={selectedEenheidId} personOptions={personOptions} />
                      ))}
                    </TaskRows>
                  )}
                </InDelen>
                {noPersonCount > noPersonTasks.length && (
                  <nldd-container padding="20" padding-block="8">
                    <nldd-text size="xs" color="secondary">
                      <p>En nog {noPersonCount - noPersonTasks.length} meer...</p>
                    </nldd-text>
                  </nldd-container>
                )}
              </nldd-container>
            )}
          </nldd-container>
        )}
      </nldd-card>
    </nldd-container>
  );
}
