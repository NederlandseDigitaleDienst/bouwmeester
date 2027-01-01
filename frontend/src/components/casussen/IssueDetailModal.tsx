import { useContext, useMemo, useRef, useState } from 'react';

import { useIsMutating } from '@tanstack/react-query';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { AfrondKnop, DetailVenster } from '@/components/common/DetailVenster';
import { Eigenschap, Eigenschappen, KeuzeVeld, PersoonVeld, TekstVeld } from '@/components/common/DetailVelden';
import { DetailSection } from '@/components/common/DetailSection';
import { RelatedItemsList } from '@/components/common/RelatedItemsList';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { vraagPath } from '@/utils/initiatiefRoutes';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useCasussen } from '@/hooks/useCasussen';
import { useDodItems } from '@/hooks/useDodItems';
import { useKanVrijgeven } from '@/hooks/useInitiatieven';
import { InitiatiefIdContext, useInitiatiefPersonOptions } from '@/hooks/useInitiatiefPersonOptions';
import { VERSLAG_UPLOAD, useDeleteIssue, useUpdateIssue, useVerslag } from '@/hooks/useIssues';
import {
  ISSUE_STATUS_LABELS,
  IssueStatus,
  TASK_STATUS_LABELS,
  TaskStatus,
  issueSoortLabel,
  type BacklogIssue,
  type IssueUpdate,
} from '@/types';
import { DodModal } from './DodModal';
import { NaarBuiten } from './NaarBuiten';
import { OnderzoeksverslagBlok } from './OnderzoeksverslagBlok';
import { OnderzoeksvraagVinkje } from './OnderzoeksvraagVinkje';

const STATUS_OPTIONS = Object.values(IssueStatus).map((value) => ({ value, label: ISSUE_STATUS_LABELS[value] }));

interface Props {
  issue: BacklogIssue | null;
  onClose: () => void;
}

/**
 * Het overzicht van één onderzoeksvraag (of ander issue), in hetzelfde venster
 * als een taak of lead (`DetailVenster`). Alles is direct te bewerken.
 * Afronden loopt via de Definition of Done, ook als je de status op
 * afgerond zet: alleen daarmee wordt een vraag af. Verhuizen naar een andere
 * casus of naar het initiatief zelf kan alleen binnen het initiatief; de
 * taken gaan mee. Een onderzoeksvraag heeft een intern antwoord, voor het
 * team, en een verslag als bestand (OnderzoeksverslagBlok); een afgeronde
 * onderzoeksvraag kan met een publieke tekst naar buiten (NaarBuiten).
 */
export function IssueDetailModal({ issue, onClose }: Props) {
  if (!issue) return null;
  // Opnieuw mounten per issue, zodat half getypte tekst niet bij een ander
  // issue terechtkomt.
  return <Paneel key={issue.id} issue={issue} onClose={onClose} />;
}

function Paneel({ issue, onClose }: { issue: BacklogIssue; onClose: () => void }) {
  const initiatiefId = useContext(InitiatiefIdContext);
  const update = useUpdateIssue();
  const deleteIssue = useDeleteIssue();
  const personOptions = useInitiatiefPersonOptions(issue.assignee ?? null);
  const { data: casussen, isSuccess: casussenGeladen } = useCasussen(initiatiefId ?? undefined);
  const dodItems = useDodItems(issue.casus_id, issue.initiatief_id ?? initiatiefId) ?? [];
  // Naar buiten brengen kan een bijdrager of eigenaar van het initiatief.
  const kanVrijgeven = useKanVrijgeven(issue.initiatief_id ?? initiatiefId);
  const initiatief = issue.initiatief_id ?? initiatiefId;
  const { openTaskDetail } = useTaskDetail();
  const { data: verslag, isSuccess: verslagGeladen } = useVerslag(issue, issue.id);
  const bestand = useRef<HTMLInputElement>(null);
  const uploadt = useIsMutating({ mutationKey: VERSLAG_UPLOAD }) > 0;
  const [dod, setDod] = useState<'afronden' | 'bekijken' | null>(null);
  const [verwijderen, setVerwijderen] = useState(false);

  const zet = (data: IssueUpdate) => update.mutate({ plek: issue, issueId: issue.id, data });
  const bewaar = (data: IssueUpdate) => update.mutateAsync({ plek: issue, issueId: issue.id, data });

  const klaar = issue.status === IssueStatus.DONE;
  const af = issue.tasks.filter((t) => t.status === TaskStatus.DONE).length;
  const dodAf = dodItems.filter((i) => issue.dod_checked.includes(i)).length;

  // Alleen casussen van hetzelfde initiatief, en bovenaan "geen casus": een
  // vraag van het initiatief zelf. De huidige casus staat er altijd in.
  const casusOptions = useMemo(() => {
    const opties = (casussen ?? [])
      .filter((c) => initiatiefId && c.initiatief_id === initiatiefId)
      .map((c) => ({ value: c.id, label: c.title }))
      .sort((a, b) => a.label.localeCompare(b.label, 'nl'));
    if (issue.casus && !opties.some((o) => o.value === issue.casus_id)) opties.unshift({ value: issue.casus.id, label: issue.casus.title });
    return [{ value: '', label: 'Geen casus, vraag van het initiatief' }, ...opties];
  }, [casussen, initiatiefId, issue.casus_id, issue.casus]);

  const zetStatus = (status: IssueStatus) => {
    if (status === issue.status) return;
    // Afgerond alleen via de DoD; de checklist zet de status zelf.
    if (status === IssueStatus.DONE) setDod('afronden');
    else return bewaar({ status });
  };
  // Heropenen: terug naar waar het werk staat; de volgende taakwijziging
  // rekent de status toch opnieuw uit.
  const heropenen = () => bewaar({ status: af > 0 ? IssueStatus.IN_PROGRESS : IssueStatus.OPEN });

  return (
    <>
      <DetailVenster
        id={issue.id}
        open
        onClose={onClose}
        soort={issueSoortLabel(issue)}
        titel={issue.title}
        onTitel={(title) => zet({ title })}
        stap={<AfrondKnop klaar={klaar} onAfronden={() => setDod('afronden')} onHeropenen={heropenen} />}
        meer={
          klaar && dodItems.length > 0 && (
            <NlddButton
              variant={dodAf < dodItems.length ? 'critical-transparent' : 'neutral-transparent'}
              onClick={() => setDod('bekijken')}
              text={`DoD ${dodAf}/${dodItems.length}`}
            />
          )
        }
        // Eén verslag per vraag; vervangen gaat bij het verslag zelf.
        toevoegen={issue.is_onderzoeksvraag && verslagGeladen && !verslag
          ? [{ text: 'Verslag', icon: 'upload', onSelect: () => bestand.current?.click() }]
          : undefined}
        toevoegenBezig={uploadt}
        onVerwijderen={() => setVerwijderen(true)}
        aangemaakt={issue.created_at}
        link={initiatief ? vraagPath(initiatief, issue.id) : undefined}
      >
        <Eigenschappen>
          {/* Opnieuw tekenen als de checklist dichtgaat: niet afgerond, dan staat de oude status er weer. */}
          <KeuzeVeld key={dod ?? 'status'} label="Status" options={STATUS_OPTIONS} value={issue.status} onKies={(v) => zetStatus(v as IssueStatus)} />
          <PersoonVeld persoon={issue.assignee} options={personOptions} onKies={(assignee_id) => bewaar({ assignee_id })} />
        </Eigenschappen>
        <TekstVeld
          label="Toelichting"
          placeholder="Waarom deze vraag, wat hoort erbij, wat is de context?"
          tekst={issue.toelichting ?? ''}
          bezig={update.isPending}
          onOpslaan={(toelichting) => bewaar({ toelichting })}
        />

        {issue.tasks.length > 0 && (
          <DetailSection title={`Taken (${af} van ${issue.tasks.length} af)`}>
            <RelatedItemsList
              items={issue.tasks.map((t) => ({
                id: t.id,
                label: t.title,
                secondaryText: [t.assignee?.naam, TASK_STATUS_LABELS[t.status]].filter(Boolean).join(' · '),
                onClick: () => openTaskDetail(t.id, issue.title),
              }))}
              maxVisible={Infinity}
            />
          </DetailSection>
        )}

        {/* Het antwoord in twee versies: intern voor het team, extern voor
            buiten (de updates en de publieke pagina). */}
        {issue.is_onderzoeksvraag && (
          <TekstVeld
            label="Antwoord, interne versie"
            placeholder="Wat is het antwoord? Voor het team, met namen en details als dat helpt. Blijft altijd binnen."
            tekst={issue.antwoord ?? ''}
            bezig={update.isPending}
            onOpslaan={(antwoord) => bewaar({ antwoord })}
          />
        )}

        {/* De externe versie: een afgeronde vraag gaat met een eigen tekst
            naar buiten. */}
        <NaarBuiten issue={issue} kanVrijgeven={kanVrijgeven} />

        {/* Het verslag als bestand; naar buiten alleen na een akkoord. */}
        {issue.is_onderzoeksvraag && <OnderzoeksverslagBlok issue={issue} kanVrijgeven={kanVrijgeven} kiezer={bestand} />}

        <DetailSection title="Gegevens">
          <Eigenschappen>
            <Eigenschap label="Soort">
              <OnderzoeksvraagVinkje checked={issue.is_onderzoeksvraag} onChange={(is_onderzoeksvraag) => zet({ is_onderzoeksvraag })} />
            </Eigenschap>
          </Eigenschappen>
          {/* Volle breedte: casusnamen zijn lang. Opnieuw tekenen zodra de
              casussen binnen zijn, de dropdown ververst zijn label niet als
              alleen de opties veranderen. */}
          <nldd-container gap="4">
            <KeuzeVeld
              key={casussenGeladen ? 'geladen' : 'laden'}
              label="Casus"
              options={casusOptions}
              value={issue.casus_id ?? ''}
              disabled={!casussenGeladen}
              ding={issue.casus_id ? { soort: 'casus', id: issue.casus_id, initiatief_id: initiatief } : null}
              onKies={(casus_id) => bewaar({ casus_id: casus_id || null })}
            />
            <nldd-text size="xs" color="secondary"><p>Verhuis je de vraag naar een andere casus of naar het initiatief, dan gaan de taken mee.</p></nldd-text>
          </nldd-container>
        </DetailSection>
      </DetailVenster>
      <DodModal issue={dod ? issue : null} mode={dod ?? 'bekijken'} onClose={() => setDod(null)} />
      <ConfirmDialog
        open={verwijderen}
        onClose={() => setVerwijderen(false)}
        onConfirm={async () => {
          try {
            await deleteIssue.mutateAsync({ plek: issue, issueId: issue.id });
            setVerwijderen(false);
            onClose();
          } catch {
            // toast is al getoond
          }
        }}
        title="Vraag verwijderen"
        confirmLabel="Verwijder vraag"
        cancelLabel="Behoud vraag"
        variant="danger"
        loading={deleteIssue.isPending}
      >
        {`"${issue.title}" wordt verwijderd. De taken eronder blijven staan in dezelfde casus, als taken zonder onderzoeksvraag.`}
      </ConfirmDialog>
    </>
  );
}
