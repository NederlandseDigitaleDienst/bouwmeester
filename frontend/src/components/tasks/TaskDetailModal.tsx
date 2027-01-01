import { useRef, useState } from 'react';
import { useGaNaar } from '@/hooks/useOpenDing';
import { DingLink } from '@/components/common/DingLink';
import { Icon } from '@/components/nldd/Icon';
import { TaskCommentsSection } from './TaskCommentsSection';
import { TaskAttachmentsSection } from './TaskAttachmentsSection';
import { useInitiatiefPersonOptions } from '@/hooks/useInitiatiefPersonOptions';
import { BestandKiezer } from '@/components/common/Bijlagen';
import { AfterPaint } from '@/components/common/AfterPaint';
import { ReferencesList } from '@/components/common/ReferencesList';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { AfrondKnop, DetailVenster } from '@/components/common/DetailVenster';
import { DatumVeld, Eigenschap, Eigenschappen, KeuzeVeld, PersoonVeld, TekstVeld, Waarde } from '@/components/common/DetailVelden';
import { useReorderSubtasks, useTask, useUpdateTask, useUploadTaskAttachment, useWorkTypes } from '@/hooks/useTasks';
import { DetailSection } from '@/components/common/DetailSection';
import { Badge } from '@/components/common/Badge';
import { TaskCreateForm } from './TaskCreateForm';
import { useIssues } from '@/hooks/useIssues';
import { useTaakVerwijderen } from '@/hooks/useTaakVerwijderen';
import { useOpNaam } from '@/contexts/OpNaamContext';
import { useTaskFormOptions } from '@/hooks/useTaskFormOptions';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { formatDateShort } from '@/utils/dates';
import { isClosedTask, isTaskOverdue } from '@/utils/taskStatus';
import {
  TaskStatus,
  TaskPriority,
  TASK_STATUS_LABELS,
  TASK_PRIORITY_LABELS,
} from '@/types';
import type { Task, TaskSubtask, TaskUpdate } from '@/types';

const STATUS_OPTIONS = Object.values(TaskStatus).map((value) => ({ value, label: TASK_STATUS_LABELS[value] }));
const PRIORITY_OPTIONS = Object.values(TaskPriority).map((value) => ({ value, label: TASK_PRIORITY_LABELS[value] }));

interface TaskDetailModalProps {
  taskId: string | null;
  open: boolean;
  onClose: () => void;
  /** Midden (standaard), of als paneel links of rechts naast een bord. */
  placement?: 'center' | 'left' | 'right';
}

/** Node van een taak buiten een casus: kiezen, en openen met het pijltje. */
function NodeVeld({ task, onOpslaan, onOpen }: { task: Task; onOpslaan: (nodeId: string) => void; onOpen: () => void }) {
  const { nodeOptions } = useTaskFormOptions();
  return (
    <nldd-container layout="row" gap="4" vertical-alignment="center">
      <nldd-container grow width="0">
        <CreatableSelect
          value={task.node_id ?? ''}
          onChange={(v) => v && v !== task.node_id && onOpslaan(v)}
          options={nodeOptions}
          placeholder="Koppel aan een onderwerp"
          required
        />
      </nldd-container>
      {/* Zonder node bij een node_id mag je die node niet zien. */}
      {task.node_id && task.node && (
        <NlddIconButton icon="external-link" accessibleLabel="Onderwerp openen" variant="neutral-transparent" size="sm" onClick={onOpen} />
      )}
    </nldd-container>
  );
}

/** Werktype, zoals in het bewerkformulier op main: kiezen, nieuw maken of leeg. */
function WerktypeVeld({ task, onOpslaan }: { task: Task; onOpslaan: (werktype: string | null) => void }) {
  const { data: workTypes = [] } = useWorkTypes();
  return (
    <CreatableSelect
      value={task.work_type ?? ''}
      onChange={(v) => (v || null) !== (task.work_type ?? null) && onOpslaan(v || null)}
      options={workTypes.map((wt) => ({ value: wt, label: wt }))}
      placeholder="bijv. Analyse, Overleg, Review..."
      onCreate={async (text) => {
        onOpslaan(text);
        return text;
      }}
      createLabel="Nieuw werktype"
      onClear={task.work_type ? () => onOpslaan(null) : undefined}
    />
  );
}

/**
 * Eén subtaak in de lijst, zoals op main: omhoog, omlaag, en openen. Een
 * subtaak is een gewone taak met eigen kenmerken; die staan op de regel.
 */
function SubtaakRij({
  subtask,
  kanOmhoog,
  kanOmlaag,
  bezig,
  onOmhoog,
  onOmlaag,
  onOpen,
}: {
  subtask: TaskSubtask;
  kanOmhoog: boolean;
  kanOmlaag: boolean;
  bezig: boolean;
  onOmhoog: () => void;
  onOmlaag: () => void;
  onOpen: () => void;
}) {
  const upRef = useRef<HTMLElement>(null);
  const downRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLElement>(null);
  useNlddEvent(upRef, 'click', onOmhoog);
  useNlddEvent(downRef, 'click', onOmlaag);
  useNlddEvent(openRef, 'click', onOpen);
  const af = subtask.status === TaskStatus.DONE;
  return (
    <nldd-list-item>
      <nldd-list-item-segment ref={upRef} button accessible-label="Omhoog" disabled={orUndef(!kanOmhoog || bezig)}>
        <Icon name="chevron-up" size="xs" />
      </nldd-list-item-segment>
      <nldd-list-item-segment ref={downRef} button accessible-label="Omlaag" disabled={orUndef(!kanOmlaag || bezig)}>
        <Icon name="chevron-down" size="xs" />
      </nldd-list-item-segment>
      <nldd-list-item-segment ref={openRef} button width="full">
        <nldd-icon-cell icon={af ? 'check-mark-circle' : 'circle'} color={af ? 'success' : 'content'} />
        <nldd-spacer-cell size="8" />
        <nldd-text-cell text={subtask.title} color={af ? 'secondary' : 'content'} width="fit-content" />
        {subtask.work_type && (
          <>
            <nldd-spacer-cell size="8" />
            <Badge color="donkerblauw">{subtask.work_type}</Badge>
          </>
        )}
        <nldd-spacer-cell size="flexible" />
        {subtask.assignee && <nldd-text-cell text={subtask.assignee.naam} color="secondary" width="fit-content" size="sm" />}
        {subtask.due_date && (
          <>
            <nldd-spacer-cell size="12" />
            <nldd-text-cell text={formatDateShort(subtask.due_date)} color="secondary" width="fit-content" size="sm" />
          </>
        )}
      </nldd-list-item-segment>
    </nldd-list-item>
  );
}

/**
 * De subtaken van een taak buiten een casus, zoals op main: een lijst met
 * omhoog en omlaag. Een nieuwe komt via Toevoegen in de voet. In een casus
 * zijn er geen subtaken.
 */
function Subtaken({ task }: { task: Task }) {
  const reorder = useReorderSubtasks();
  const { openTaskDetail } = useTaskDetail();
  const subtasks = task.subtasks ?? [];
  const verplaats = (index: number, richting: -1 | 1) => {
    const nieuwIndex = index + richting;
    if (nieuwIndex < 0 || nieuwIndex >= subtasks.length) return;
    const ids = subtasks.map((s) => s.id);
    [ids[index], ids[nieuwIndex]] = [ids[nieuwIndex], ids[index]];
    reorder.mutate({ taskId: task.id, taskIds: ids });
  };
  if (subtasks.length === 0) return null;
  return (
    <DetailSection title="Subtaken" count={subtasks.length}>
      <nldd-list appearance="simple" accessible-label="Subtaken">
        {subtasks.map((sub, i) => (
          <SubtaakRij
            key={sub.id}
            subtask={sub}
            kanOmhoog={i > 0}
            kanOmlaag={i < subtasks.length - 1}
            bezig={reorder.isPending}
            onOmhoog={() => verplaats(i, -1)}
            onOmlaag={() => verplaats(i, 1)}
            onOpen={() => openTaskDetail(sub.id, task.title)}
          />
        ))}
      </nldd-list>
    </DetailSection>
  );
}

function EenheidVeld({ task, onOpslaan }: { task: Task; onOpslaan: (eenheidId: string | null) => unknown }) {
  const { eenheidOptions } = useTaskFormOptions();
  return (
    <KeuzeVeld
      label="Verantwoordelijke eenheid"
      options={eenheidOptions.map((o) => ({ value: o.value, label: o.label }))}
      value={task.organisatie_eenheid_id ?? ''}
      ding={task.organisatie_eenheid_id ? { soort: 'eenheid', id: task.organisatie_eenheid_id } : null}
      onKies={(id) => onOpslaan(id || null)}
    />
  );
}

/**
 * Alles van één taak, direct te bewerken: keuzelijsten en de datum slaan
 * meteen op, de beschrijving met Bewaar. Opnieuw gemount per taak, zodat half
 * getypte tekst niet bij een andere taak terechtkomt.
 */
function TaakVelden({ task, zetStatus }: { task: Task; zetStatus: (status: TaskStatus) => unknown }) {
  const updateTask = useUpdateTask();
  const zet = (data: TaskUpdate) => updateTask.mutate({ id: task.id, data });
  const bewaar = (data: TaskUpdate) => updateTask.mutateAsync({ id: task.id, data });
  const { openNodeDetail } = useNodeDetail();
  const { openOpdrachtDetail } = useOpdrachtDetail();
  const gaNaar = useGaNaar();
  // Voor een casustaak alleen leden van het initiatief (de backend weigert
  // een niet-lid met 400); daarbuiten iedereen.
  const isWerk = isWerkTaak(task);
  const personOptions = useInitiatiefPersonOptions(task.assignee ?? null, werkInitiatief(task));
  // De onderzoeksvraag waar de taak onder hangt: alleen tonen. Een taak naar
  // een andere vraag verplaatsen kan hier bewust niet.
  const { data: vragen } = useIssues(task.casus_id ?? null);
  const vraag = vragen?.find((v) => v.id === task.issue_id) ?? task.issue;

  return (
    <>
      <Eigenschappen>
        <KeuzeVeld label="Status" options={STATUS_OPTIONS} value={task.status} onKies={(v) => zetStatus(v as TaskStatus)} />
        <PersoonVeld persoon={task.assignee} options={personOptions} onKies={(assignee_id) => bewaar({ assignee_id })} />
        <DatumVeld label="Deadline" datum={task.due_date} teLaat={isTaskOverdue(task)} onOpslaan={(due_date) => bewaar({ due_date })} />
        <KeuzeVeld label="Prioriteit" options={PRIORITY_OPTIONS} value={task.priority} onKies={(v) => bewaar({ priority: v as TaskPriority })} />
        {/* Waar de taak bij hoort. */}
        {task.casus && (
          <Eigenschap label="Casus">
            <DingLink ding={{ soort: 'casus', id: task.casus.id, initiatief_id: task.casus.initiatief_id }} naam={task.casus.title} />
          </Eigenschap>
        )}
        {isWerk && (
          <Eigenschap label="Onderzoeksvraag">
            {task.issue_id ? (
              <DingLink ding={{ soort: 'vraag', id: task.issue_id, initiatief_id: werkInitiatief(task) }} naam={vraag?.title ?? 'Laden...'} />
            ) : (
              <Waarde leeg />
            )}
          </Eigenschap>
        )}
        {task.opdracht && (
          <Eigenschap label="Opdracht">
            <NlddActionText text={task.opdracht.titel} size="sm" onClick={() => openOpdrachtDetail(task.opdracht!.id, task.title)} />
          </Eigenschap>
        )}
      </Eigenschappen>
      {/* Over de volle breedte: titels van onderwerpen zijn lang. */}
      {!isWerk && (
        <Eigenschap label="Bij onderwerp">
          <NodeVeld task={task} onOpslaan={(node_id) => zet({ node_id })} onOpen={() => openNodeDetail(task.node_id!, task.title)} />
        </Eigenschap>
      )}

      <TekstVeld
        label="Beschrijving"
        placeholder="Wat moet er gebeuren, wanneer is het af, en wat wil je onthouden? Gebruik @ om iemand te noemen."
        tekst={task.description ?? ''}
        bezig={updateTask.isPending}
        onOpslaan={(description) => updateTask.mutateAsync({ id: task.id, data: { description } })}
      />

      {/* Een taak in een casus heeft geen subtaken; daarbuiten (een taak aan
          een node) wel, zoals op main. */}
      <AfterPaint>
        <TaskCommentsSection taskId={task.id} />
        {!isWerk && <Subtaken task={task} />}
        <TaskAttachmentsSection taskId={task.id} />
        <ReferencesList targetId={task.id} />
        {(!isWerk || task.organisatie_eenheid_id || task.parlementair_item_id) && (
          <DetailSection title="Gegevens">
            <Eigenschappen>
              {/* Bij een casustaak zegt de casus waar het werk hoort; de
                  eenheid alleen als die er toch op staat. */}
              {(task.organisatie_eenheid_id || !isWerk) && (
                <EenheidVeld task={task} onOpslaan={(organisatie_eenheid_id) => bewaar({ organisatie_eenheid_id })} />
              )}
              {/* Een taak buiten een casus hangt aan een node; die is te kiezen,
                  ook bij een subtaak. Het werktype hoort bij het bestaande
                  werk in Bouwmeester, niet bij een casus. */}
              {!isWerk && (
                <Eigenschap label="Werktype">
                  <WerktypeVeld task={task} onOpslaan={(work_type) => zet({ work_type })} />
                </Eigenschap>
              )}
              {task.parlementair_item_id && (
                <Eigenschap label="Beoordeling">
                  <NlddActionText
                    text="Ga naar beoordeling"
                    size="sm"
                    onClick={() => gaNaar(`/parlementair?item=${task.parlementair_item_id}`)}
                  />
                </Eigenschap>
              )}
            </Eigenschappen>
          </DetailSection>
        )}
      </AfterPaint>
    </>
  );
}

/** Werk: een taak in een casus of onder een vraag zonder casus. */
const isWerkTaak = (task: Task) => !!(task.casus_id || task.issue_id);
/** Het initiatief van dat werk: van de casus, of anders van de vraag. */
const werkInitiatief = (task: Task) => task.casus?.initiatief_id ?? task.issue?.initiatief_id ?? null;

export function TaskDetailModal({ taskId, open, onClose, placement = 'center' }: TaskDetailModalProps) {
  const { data: task, isLoading } = useTask(taskId);
  const { taskParentLabel } = useTaskDetail();
  const { vraagBevestiging, element: verwijderen } = useTaakVerwijderen({ onVerwijderd: onClose });
  const updateTask = useUpdateTask();
  // Zonder eigenaar naar In uitvoering of Afgerond: vragen of hij op naam
  // moet, met dezelfde keuze aan mensen als in het venster.
  const vraagOpNaam = useOpNaam();
  const upload = useUploadTaskAttachment();
  const bestanden = useRef<HTMLInputElement>(null);
  const [subtaak, setSubtaak] = useState(false);

  if (!open) return null;

  const zetStatus = (status: TaskStatus) =>
    task &&
    updateTask.mutateAsync({ id: task.id, data: { status } }, { onSuccess: () => vraagOpNaam(task, status, werkInitiatief(task)) });

  return (
    <>
      <DetailVenster
        id={taskId}
        open={open}
        onClose={onClose}
        soort="Taak"
        titel={task?.title}
        laden={isLoading}
        link={`/tasks?task=${taskId}`}
        onTitel={(title) => task && updateTask.mutate({ id: task.id, data: { title } })}
        // Naast een bord (een gekozen kant) is er niets om naar terug te gaan:
        // terug zou hetzelfde doen als Sluit.
        terugNaar={placement === 'center' ? taskParentLabel : null}
        placement={placement === 'center' ? 'right' : placement}
        stap={task && (
          <AfrondKnop
            klaar={isClosedTask(task)}
            onAfronden={() => zetStatus(TaskStatus.DONE)}
            onHeropenen={() => zetStatus(TaskStatus.OPEN)}
          />
        )}
        toevoegen={task && [
          { text: 'Bijlage', icon: 'paperclip', onSelect: () => bestanden.current?.click() },
          ...(isWerkTaak(task) ? [] : [{ text: 'Subtaak', icon: 'check-list', onSelect: () => setSubtaak(true) }]),
        ]}
        toevoegenBezig={upload.isPending}
        onVerwijderen={() => task && vraagBevestiging({ id: task.id, title: task.title, subtaken: task.subtasks?.length ?? 0 })}
        aangemaakt={task?.created_at}
        bijgewerkt={task?.updated_at}
      >
        {task && <TaakVelden key={task.id} task={task} zetStatus={zetStatus} />}
        {task && (
          <>
            <BestandKiezer ref={bestanden} onKies={(files) => files.forEach((file) => upload.mutate({ taskId: task.id, file }))} />
            <TaskCreateForm open={subtaak} onClose={() => setSubtaak(false)} nodeId={task.node_id ?? undefined} parentId={task.id} />
          </>
        )}
      </DetailVenster>
      {verwijderen}
    </>
  );
}
