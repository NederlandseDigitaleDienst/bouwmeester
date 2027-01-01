import { useState, useEffect, useMemo } from 'react';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { Modal } from '@/components/common/Modal';
import { UnassignedTasksSection } from '@/components/eenheid/UnassignedTasksSection';
import { TaskRows } from '@/components/tasks/TaskRows';
import { useOrganisatieFlat, useManagedEenheden } from '@/hooks/useOrganisatie';
import { useEenheidOverview, useTasksByPerson } from '@/hooks/useTasks';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { formatOrganisatieType, type EenheidPersonTaskStats } from '@/types';

const tellingen = (t: Pick<EenheidPersonTaskStats, 'open_count' | 'in_progress_count' | 'done_count'>) => [
  `${t.open_count} open`,
  `${t.in_progress_count} in uitvoering`,
  `${t.done_count} afgerond`,
];

const teLaat = (aantal: number) => (aantal > 0 ? { tekst: `${aantal} te laat`, kleur: 'rood' as const } : null);

/** What one person has to do, beside the overview. */
function PersoonTaken({ persoon, onClose }: { persoon: EenheidPersonTaskStats; onClose: () => void }) {
  const { data: taken, isLoading } = useTasksByPerson(persoon.person_id);
  const { openTaskDetail } = useTaskDetail();
  return (
    <Modal open onClose={onClose} title={persoon.person_naam} entityLabel="Taken" placement="right">
      {isLoading ? (
        <LoadingSpinner padding="16" />
      ) : !taken?.length ? (
        <EmptyState icon="check-list" title="Nog geen taken" />
      ) : (
        <TaskRows tasks={taken} label={`Taken van ${persoon.person_naam}`} onOpen={(t) => openTaskDetail(t.id)} showStatus />
      )}
    </Modal>
  );
}

/** Who in an eenheid has which tasks, and what is not handed out yet: a tab of Taken. */
export function EenheidOverzicht() {
  const { currentPerson } = useCurrentPerson();
  const { data: managedEenheden } = useManagedEenheden(currentPerson?.id);
  const { data: eenheden } = useOrganisatieFlat();

  const [persoon, setPersoon] = useState<EenheidPersonTaskStats | null>(null);
  const [selectedEenheidId, setSelectedEenheidId] = useState<string>('');

  const eenheidOptions = useMemo(
    () =>
      (eenheden ?? []).map((e) => ({
        value: e.id,
        label: e.naam,
        description: formatOrganisatieType(e.type),
      })),
    [eenheden],
  );

  // Auto-select managed unit on load
  useEffect(() => {
    if (selectedEenheidId) return;
    if (managedEenheden && managedEenheden.length > 0) {
      setSelectedEenheidId(managedEenheden[0].id);
    }
  }, [managedEenheden, selectedEenheidId]);

  const { data: overview, isLoading, isError } = useEenheidOverview(
    selectedEenheidId || null,
  );

  return (
    <nldd-container gap="24">
      {/* Org unit selector */}
      <nldd-container max-width="448px">
        <CreatableSelect
          label="Eenheid"
          value={selectedEenheidId}
          onChange={setSelectedEenheidId}
          options={eenheidOptions}
          placeholder="Kies een eenheid..."
          required
        />
      </nldd-container>

      {!selectedEenheidId && (
        <EmptyState
          icon="apartment-building"
          title="Kies een eenheid"
          description="Dan zie je wie welke taken heeft."
        />
      )}

      {selectedEenheidId && isLoading && (
        <nldd-container padding="32">
          <LoadingSpinner />
        </nldd-container>
      )}

      {selectedEenheidId && isError && (
        <nldd-banner
          variant="critical"
          size="sm"
          text="Het overzicht is niet op te halen. Probeer het opnieuw."
        />
      )}

      {selectedEenheidId && overview && (
        <nldd-container gap="24">
          <UnassignedTasksSection
            noUnitTasks={overview.unassigned_no_unit}
            noUnitCount={overview.unassigned_no_unit_count}
            noPersonTasks={overview.unassigned_no_person}
            noPersonCount={overview.unassigned_no_person_count}
            eenheidType={overview.eenheid_type}
            selectedEenheidId={selectedEenheidId}
          />

          <nldd-container gap="12">
            <nldd-title size="display-5"><h2>Taken per persoon</h2></nldd-title>
            {overview.by_person.length === 0 ? (
              <nldd-text size="sm" color="secondary"><p>Hier werkt nog niemand.</p></nldd-text>
            ) : (
              <Lijst rijen={overview.by_person} label="Taken per persoon" wat="mensen">
                {(p) => (
                  <LijstRij
                    key={p.person_id}
                    titel={p.person_naam}
                    feiten={tellingen(p)}
                    status={teLaat(p.overdue_count)}
                    onOpen={() => setPersoon(p)}
                  />
                )}
              </Lijst>
            )}
          </nldd-container>

          {overview.by_subeenheid.length > 0 && (
            <nldd-container gap="12">
              <nldd-title size="display-5"><h2>Onderliggende eenheden</h2></nldd-title>
              <Lijst rijen={overview.by_subeenheid} label="Onderliggende eenheden" wat="eenheden">
                {(sub) => (
                  <LijstRij
                    key={sub.eenheid_id}
                    titel={sub.eenheid_naam}
                    feiten={[formatOrganisatieType(sub.eenheid_type), ...tellingen(sub)]}
                    status={teLaat(sub.overdue_count)}
                    onOpen={() => setSelectedEenheidId(sub.eenheid_id)}
                  />
                )}
              </Lijst>
            </nldd-container>
          )}
        </nldd-container>
      )}
      {persoon && <PersoonTaken persoon={persoon} onClose={() => setPersoon(null)} />}
    </nldd-container>
  );
}
