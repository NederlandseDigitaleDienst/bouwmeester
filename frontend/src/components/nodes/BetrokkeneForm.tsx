import { useState } from 'react';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { PersonQuickCreateForm } from '@/components/people/PersonQuickCreateForm';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useAddNodeStakeholder } from '@/hooks/useNodes';
import { usePeople } from '@/hooks/usePeople';
import { useCreateStakeholderAssessment } from '@/hooks/useStakeholderAssessments';
import { STAKEHOLDER_ROL_LABELS, formatFunctie } from '@/types';
import type { Betrokkene } from '@/utils/betrokkenen';

const ROL_OPTIONS = Object.entries(STAKEHOLDER_ROL_LABELS).map(([value, label]) => ({ value, label }));

interface BetrokkeneFormProps {
  nodeId: string;
  /** Who is in the list already. */
  betrokkenen: Betrokkene[];
  /** Give this person a role, instead of adding someone. */
  forPerson?: Betrokkene;
  /** May give roles on this node. */
  canGrant: boolean;
  /** May record how someone stands. */
  canAssess: boolean;
  onClose: () => void;
  onAdded: (personId: string) => void;
}

/** Adds someone to a node, with a role or only to record belang and houding. */
export function BetrokkeneForm({ nodeId, betrokkenen, forPerson, canGrant, canAssess, onClose, onAdded }: BetrokkeneFormProps) {
  const { data: people } = usePeople();
  const addRole = useAddNodeStakeholder();
  const addAssessment = useCreateStakeholderAssessment();
  const [chosenId, setChosenId] = useState('');
  const [rol, setRol] = useState(canGrant ? 'betrokken' : '');
  const [newName, setNewName] = useState<string | null>(null);

  const personId = forPerson?.personId ?? chosenId;
  const inList = betrokkenen.find((b) => b.personId === personId);
  const isAgent = people?.find((p) => p.id === personId)?.is_agent;

  const personError = () => {
    if (!personId) return 'Er moet een persoon gekozen zijn.';
    if (rol) return inList?.rollen.some((r) => r.rol === rol) && 'Deze persoon heeft deze rol al.';
    if (isAgent) return 'Een agent kan alleen met een rol in de lijst.';
    return !!inList && 'Deze persoon staat al in de lijst.';
  };
  const { errors, check } = useFormCheck({ person: personError() });

  const save = () => {
    if (!check()) return;
    const done = { onSuccess: () => onAdded(personId) };
    if (rol) addRole.mutate({ nodeId, data: { person_id: personId, rol } }, done);
    else addAssessment.mutate({ person_id: personId, scope_type: 'corpus_node', scope_id: nodeId }, done);
  };

  return (
    <>
      <Modal
        form
        open
        onClose={onClose}
        dismissText="Annuleer"
        title={forPerson ? `Rol voor ${forPerson.naam}` : 'Betrokkene toevoegen'}
        size="sm"
        footer={
          <FormModalFooter
            onSubmit={save}
            submitLabel={forPerson ? 'Geef rol' : 'Voeg toe'}
            isLoading={addRole.isPending || addAssessment.isPending}
          />
        }
      >
        <nldd-form>
          <form noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
            <nldd-container gap="16">
              {!forPerson && (
                <CreatableSelect
                  label="Persoon"
                  value={chosenId}
                  onChange={setChosenId}
                  options={(people ?? []).map((p) => ({ value: p.id, label: p.naam, description: formatFunctie(p.functie) }))}
                  placeholder="Kies een persoon"
                  required
                  error={errors.person}
                  {...(canGrant
                    ? {
                        onCreate: async (text: string) => {
                          setNewName(text);
                          return null;
                        },
                        createLabel: 'Nieuwe persoon aanmaken',
                      }
                    : {})}
                />
              )}
              {canGrant && (
                <Select
                  label="Rol"
                  value={rol}
                  onChange={(e) => setRol(e.target.value)}
                  options={canAssess && !forPerson ? [...ROL_OPTIONS, { value: '', label: 'Geen rol' }] : ROL_OPTIONS}
                  required
                />
              )}
              <nldd-text size="sm" color="secondary">
                <p>
                  {rol
                    ? 'Wie een rol krijgt, krijgt daar een melding van.'
                    : 'Zonder rol leg je alleen belang, invloed en houding vast. Deze persoon krijgt daar geen melding van.'}
                </p>
              </nldd-text>
            </nldd-container>
          </form>
        </nldd-form>
      </Modal>
      <PersonQuickCreateForm
        open={newName !== null}
        onClose={() => setNewName(null)}
        initialName={newName ?? ''}
        onCreated={setChosenId}
      />
    </>
  );
}
