import { useMemo, useRef } from 'react';
import { LoadError } from '@/components/common/LoadError';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddListItemButton, NlddListItemLink } from '@/components/nldd/NlddLink';
import { useTaakAfvinken } from '@/components/tasks/useTaakAfvinken';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useLeads } from '@/hooks/useLeads';
import { useTasksByPerson } from '@/hooks/useTasks';
import type { Lead, Task } from '@/types';
import { formatDateShort, isOverdue, todayISO } from '@/utils/dates';
import { isTaskOverdue } from '@/utils/taskStatus';
import { cellText, PHONE_MAX, shorten } from './cellText';
import { todosOf } from './todo';

/** Enough to start with, and the messages below stay in sight. */
const SHOWN = 5;

function DateCell({ date }: { date: string | null }) {
  if (!date) return null;
  const late = isOverdue(date);
  const text = date.slice(0, 10) === todayISO() ? 'Vandaag' : formatDateShort(date);
  return (
    <>
      <nldd-spacer-cell size="8" />
      <nldd-text-cell
        width="fit-content"
        min-width="max-content"
        horizontal-alignment="right"
        size="sm"
        text={text}
        {...(late ? { 'supporting-text': 'Te laat' } : {})}
        color={late ? 'critical' : 'secondary'}
      />
    </>
  );
}

function TaskTodo({ task }: { task: Task }) {
  const { openTaskDetail } = useTaskDetail();
  const { toggleDone } = useTaakAfvinken(task);
  const checkRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLElement>(null);
  useNlddEvent(checkRef, 'click', toggleDone);
  useNlddEvent(openRef, 'click', () => openTaskDetail(task.id));
  // What it belongs to; a task of its own has nothing to add.
  const about = task.casus?.title ?? task.issue?.title ?? task.node?.title ?? task.opdracht?.titel;

  return (
    <nldd-list-item>
      <nldd-list-item-segment ref={checkRef} button accessible-label={`Markeer als afgerond: ${task.title}`}>
        <nldd-icon-cell icon="circle" color="accent" />
      </nldd-list-item-segment>
      <nldd-list-item-segment ref={openRef} button width="full">
        <nldd-text-cell text={cellText(task.title)} {...(about ? { 'supporting-text': cellText(shorten(about, PHONE_MAX)) } : {})} />
        <DateCell date={task.due_date ?? null} />
      </nldd-list-item-segment>
    </nldd-list-item>
  );
}

function LeadTodo({ lead }: { lead: Lead }) {
  const { openLeadDetail } = useLeadDetail();
  return (
    <NlddListItemButton onClick={() => openLeadDetail(lead.id)}>
      <nldd-icon-cell icon="lightbulb" color="accent" />
      {/* As wide as the edge of the circle beside a task, so the texts line up. */}
      <nldd-spacer-cell size="20" />
      <nldd-text-cell
        text={cellText(lead.next_action || lead.title)}
        supporting-text={cellText(shorten(lead.next_action ? `Lead: ${lead.title}` : 'Lead', PHONE_MAX))}
      />
      <DateCell date={lead.next_action_date} />
    </NlddListItemButton>
  );
}

/** What there is for you to do, first thing on the screen: the tasks and leads themselves, not a count of them. */
export function InboxTodo({ personId }: { personId: string | null }) {
  const tasks = useTasksByPerson(personId);
  const leads = useLeads({ assignee_id: personId ?? undefined, next_action_filter: 'due' }, !!personId);
  const todos = useMemo(() => todosOf(tasks.data ?? [], leads.data ?? []), [tasks.data, leads.data]);

  const openTasks = todos.filter((todo) => todo.kind === 'task');
  const shownTasks = todos.slice(0, SHOWN).filter((todo) => todo.kind === 'task').length;
  const late = openTasks.filter((todo) => isTaskOverdue(todo.task)).length;
  const loading = tasks.isLoading || leads.isLoading;
  const failed = (tasks.isError && !tasks.data) || (leads.isError && !leads.data);

  // Without a person (local development) nothing is anyone's.
  if (!personId) return null;

  return (
    <nldd-container gap="12">
      <nldd-title size="display-5" heading-level={2} text="Te doen" />
      {failed && !loading && (
        <LoadError
          what="Wat je te doen hebt"
          onRetry={() => {
            void tasks.refetch();
            void leads.refetch();
          }}
        />
      )}
      {(!failed || todos.length > 0) && (
        <nldd-list appearance="box-base" accessible-label="Te doen">
          {/* Together, so nothing moves under a finger when the second answer comes in. */}
          {!loading &&
            todos
              .slice(0, SHOWN)
              .map((todo) =>
                todo.kind === 'task' ? <TaskTodo key={todo.task.id} task={todo.task} /> : <LeadTodo key={todo.lead.id} lead={todo.lead} />,
              )}
          {/* Only while some of them are not in sight above. */}
          {!loading && openTasks.length > shownTasks && (
            <NlddListItemLink to="/tasks?toon=open">
              <nldd-icon-cell icon="check-list" color="secondary" />
              <nldd-spacer-cell size="20" />
              <nldd-text-cell
                text={`Alle ${openTasks.length} open taken`}
                {...(late > 0 ? { 'supporting-text': `${late} te laat` } : {})}
              />
              <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
            </NlddListItemLink>
          )}
          <nldd-inline-dialog
            slot="empty"
            {...(loading ? { variant: 'loading' as const } : {})}
            text={loading ? 'Kijken wat er te doen is' : 'Je bent bij'}
            {...(loading ? {} : { 'supporting-text': 'Taken op jouw naam en leads die iets van je vragen, komen hier te staan.' })}
          />
        </nldd-list>
      )}
    </nldd-container>
  );
}
