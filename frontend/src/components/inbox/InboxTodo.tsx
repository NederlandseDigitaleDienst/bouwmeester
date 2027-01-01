import { useMemo, useState } from 'react';
import { useAdminParts } from '@/components/admin/useAdminParts';
import { IssueDetailModal } from '@/components/casussen/IssueDetailModal';
import { InDelen } from '@/components/common/InDelen';
import { LijstRij } from '@/components/common/LijstRij';
import { LoadError } from '@/components/common/LoadError';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useTaakAfvinken } from '@/components/tasks/useTaakAfvinken';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useVragenOpNaam } from '@/hooks/useCasussen';
import { InitiatiefIdContext } from '@/hooks/useInitiatiefPersonOptions';
import { useLastValue } from '@/hooks/useLastValue';
import { useLeads } from '@/hooks/useLeads';
import { useTasksByPerson } from '@/hooks/useTasks';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { issueSoortLabel, type BacklogIssue, type Lead, type Task } from '@/types';
import { formatDateShort, isOverdue, todayISO } from '@/utils/dates';
import { EENHEID_PATH } from '@/utils/navigation';
import { isTaskOverdue } from '@/utils/taskStatus';
import { PHONE_MAX, shorten } from './cellText';
import { decisionsOf } from './decisions';
import { todosOf, type Todo } from './todo';

/** Enough to start with, and the messages below stay in sight. */
const SHOWN = 5;

function datumOf(date: string | null | undefined) {
  if (!date) return null;
  const laat = isOverdue(date);
  return { tekst: date.slice(0, 10) === todayISO() ? 'Vandaag' : formatDateShort(date), laat, onder: laat ? 'Te laat' : undefined };
}

/** As wide as the circle beside a task, so the titles line up. */
function Kind({ icon }: { icon: string }) {
  return (
    <>
      <nldd-icon-cell icon={icon} color="accent" />
      <nldd-spacer-cell size="8" />
    </>
  );
}

function TaskTodo({ task }: { task: Task }) {
  const { openTaskDetail } = useTaskDetail();
  const { toggleDone } = useTaakAfvinken(task);
  // What it belongs to; a task of its own has nothing to add.
  const about = task.casus?.title ?? task.issue?.title ?? task.node?.title ?? task.opdracht?.titel;
  return (
    <LijstRij
      titel={task.title}
      afvinken={{ af: false, onToggle: toggleDone }}
      feiten={[about && shorten(about, PHONE_MAX)]}
      datum={datumOf(task.due_date)}
      onOpen={() => openTaskDetail(task.id)}
    />
  );
}

function LeadTodo({ lead }: { lead: Lead }) {
  const { openLeadDetail } = useLeadDetail();
  return (
    <LijstRij
      titel={lead.next_action || lead.title}
      vooraan={<Kind icon="lightbulb" />}
      feiten={[shorten(lead.next_action ? `Lead: ${lead.title}` : 'Lead', PHONE_MAX)]}
      datum={datumOf(lead.next_action_date)}
      onOpen={() => openLeadDetail(lead.id)}
    />
  );
}

function VraagTodo({ vraag, onOpen }: { vraag: BacklogIssue; onOpen: () => void }) {
  const about = [issueSoortLabel(vraag), vraag.casus?.title].filter(Boolean).join(': ');
  return (
    <LijstRij
      titel={vraag.title}
      vooraan={<Kind icon="question-mark-circle" />}
      feiten={[shorten(about, PHONE_MAX)]}
      onOpen={onOpen}
    />
  );
}

/** Something to decide, which opens the place where that is done. */
function DecisionTodo({ to, icon, text, supporting }: { to: string; icon: string; text: string; supporting?: string }) {
  return <LijstRij titel={text} vooraan={<Kind icon={icon} />} feiten={[supporting && shorten(supporting, PHONE_MAX)]} to={to} />;
}

const keyOf = (todo: Todo) => (todo.kind === 'task' ? todo.task.id : todo.kind === 'lead' ? todo.lead.id : todo.vraag.id);
const tasksToDivide = (n: number) => (n === 1 ? '1 taak' : `${n} taken`);

/**
 * Everything that asks something of this person, first thing on the screen and
 * until it is done: what waits for a decision, which a manager or administrator
 * has, then the tasks, questions and leads themselves. It follows how things
 * stand, so it cannot be clicked away, and goes when someone else did it.
 */
export function InboxTodo({ personId, withoutUnit = 0, withoutPerson = 0 }: {
  personId: string | null;
  /** Open tasks nobody and no eenheid has yet, of the whole organisation. */
  withoutUnit?: number;
  /** Open tasks of the eenheid this person leads, without a name on them. */
  withoutPerson?: number;
}) {
  const tasks = useTasksByPerson(personId);
  const leads = useLeads({ assignee_id: personId ?? undefined, next_action_filter: 'due' }, !!personId);
  const vragen = useVragenOpNaam();
  const { parts, counting } = useAdminParts();
  const sheet = useUrlSheet();
  const [all, setAll] = useState(false);

  const todos = useMemo(() => todosOf(tasks.data ?? [], leads.data ?? [], vragen.data ?? []), [tasks.data, leads.data, vragen.data]);
  const decisions = useMemo(() => decisionsOf(parts), [parts]);
  const late = todos.filter((todo) => (todo.kind === 'task' ? isTaskOverdue(todo.task) : !!todo.date && isOverdue(todo.date))).length;

  const openVraag = vragen.data?.find((vraag) => vraag.id === sheet.params.get('vraag')) ?? null;
  const shownVraag = useLastValue(openVraag);

  const sources = [tasks, leads, vragen];
  const loading = counting || sources.some((query) => query.isLoading);
  const failed = sources.some((query) => query.isError && !query.data);
  const nothing = todos.length + decisions.length + withoutUnit + withoutPerson === 0;

  // Without a person (local development) nothing is anyone's.
  if (!personId) return null;

  return (
    <nldd-container gap="12">
      <nldd-title size="display-5" heading-level={2} text="Te doen" />
      {failed && !loading && (
        <LoadError
          what="Wat je te doen hebt"
          onRetry={() => sources.forEach((query) => void query.refetch())}
        />
      )}
      {(!failed || !nothing) && (
        <InDelen rows={loading ? [] : all ? todos : todos.slice(0, SHOWN)} wat="dingen te doen">
          {(shown) => (
            <nldd-list appearance="box-base" accessible-label="Te doen">
              {/* Together, so nothing moves under a finger when the second answer comes in. */}
              {!loading && (
                <>
                  {decisions.map(({ id, icon, text, names }) => (
                    <DecisionTodo key={id} to={`/admin?tab=${id}`} icon={icon} text={text} supporting={names} />
                  ))}
                  {withoutPerson > 0 && (
                    <DecisionTodo to={EENHEID_PATH} icon="users" text={`${tasksToDivide(withoutPerson)} in jouw eenheid zonder verantwoordelijke`} />
                  )}
                  {withoutUnit > 0 && (
                    <DecisionTodo to={EENHEID_PATH} icon="apartment-building" text={`${tasksToDivide(withoutUnit)} zonder eenheid`} />
                  )}
                </>
              )}
              {shown.map((todo) =>
                todo.kind === 'task' ? <TaskTodo key={keyOf(todo)} task={todo.task} />
                : todo.kind === 'lead' ? <LeadTodo key={keyOf(todo)} lead={todo.lead} />
                : <VraagTodo key={keyOf(todo)} vraag={todo.vraag} onOpen={() => sheet.push('vraag', todo.vraag.id)} />,
              )}
              {/* Only while some of them are not in sight above. */}
              {!loading && todos.length > SHOWN && (
                <NlddListItemButton onClick={() => setAll(!all)} expanded={all}>
                  <nldd-icon-cell icon="check-list" color="secondary" />
                  <nldd-spacer-cell size="20" />
                  <nldd-text-cell
                    text={all ? 'Toon minder' : `Toon alle ${todos.length}`}
                    {...(late > 0 && !all ? { 'supporting-text': `${late} te laat` } : {})}
                  />
                  <nldd-icon-cell icon="chevron-right" disclosure size="20" color="secondary" />
                </NlddListItemButton>
              )}
              {(loading || nothing) && (
                <nldd-inline-dialog
                  slot="empty"
                  {...(loading ? { variant: 'loading' as const } : {})}
                  text={loading ? 'Kijken wat er te doen is' : 'Je bent bij'}
                  {...(loading ? {} : { 'supporting-text': 'Alles wat iets van je vraagt, komt hier te staan tot het klaar is.' })}
                />
              )}
            </nldd-list>
          )}
        </InDelen>
      )}
      <InitiatiefIdContext.Provider value={shownVraag?.initiatief_id ?? shownVraag?.casus?.initiatief_id ?? null}>
        <IssueDetailModal issue={openVraag} onClose={() => sheet.close('vraag')} />
      </InitiatiefIdContext.Provider>
    </nldd-container>
  );
}
