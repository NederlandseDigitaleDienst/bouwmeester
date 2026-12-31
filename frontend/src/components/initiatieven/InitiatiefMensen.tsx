import { useMemo, useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import type { MenuAction } from '@/components/nldd/ActionMenu';
import { RowActions } from '@/components/nldd/RowActions';
import {
  useAddInitiatiefMember,
  useRemoveInitiatiefMember,
  useUpdateInitiatiefMemberRole,
  useAddInitiatiefEenheid,
  useRemoveInitiatiefEenheid,
  useUpdateInitiatiefEenheidRol,
  useInitiatiefPersonen,
} from '@/hooks/useInitiatieven';
import { usePeople } from '@/hooks/usePeople';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { INITIATIEF_ROL_LABELS, formatFunctie } from '@/types';
import type { InitiatiefDetail } from '@/types';
import { StakeholderTab } from '@/components/stakeholders/StakeholderTab';
import { useStakeholderAssessments } from '@/hooks/useStakeholderAssessments';
import { InstellingenBlok } from './InstellingenBlok';

/** "1 lid", "3 leden": een telling met het juiste woord. */
const tel = (n: number, een: string, meer: string) => `${n} ${n === 1 ? een : meer}`;

/**
 * The "Mensen" tab: who works on the initiatief (members and eenheden, which
 * both grant access) and who has a stake in it (stakeholders, which grant
 * nothing). Only an eigenaar changes membership; contributors can assess
 * stakeholders.
 *
 * Elk onderdeel is een inklapbaar blok met de telling in de kop, zoals de
 * instellingen: dicht is de tab een overzicht. Het team staat open, want dat
 * is waar je meestal voor komt: wie kan dit initiatief zien.
 */
export function InitiatiefMensen({ initiatief }: { initiatief: InitiatiefDetail }) {
  const isEigenaar = initiatief.access_level === 'eigenaar';
  const canEdit = isEigenaar || initiatief.access_level === 'contributor';
  const { data: personen } = useInitiatiefPersonen(initiatief.id);
  const teamGrootte = (personen ?? []).filter((p) => !p.is_agent).length;
  const { data: stakeholders } = useStakeholderAssessments('initiatief', initiatief.id);

  return (
    <nldd-container gap="12">
      <InstellingenBlok icon="users" titel="Team" samenvatting={personen ? tel(teamGrootte, 'persoon', 'mensen') : undefined} defaultOpen>
        <Team initiatief={initiatief} />
      </InstellingenBlok>
      <InstellingenBlok icon="person" titel="Leden" samenvatting={tel(initiatief.members.length, 'lid', 'leden')}>
        <Members initiatief={initiatief} isEigenaar={isEigenaar} />
      </InstellingenBlok>
      {(isEigenaar || initiatief.eenheden.length > 0) && (
        <InstellingenBlok icon="apartment-building" titel="Organisatie-eenheden" samenvatting={tel(initiatief.eenheden.length, 'eenheid', 'eenheden')}>
          <Eenheden initiatief={initiatief} isEigenaar={isEigenaar} />
        </InstellingenBlok>
      )}
      <InstellingenBlok icon="centralized-network" titel="Stakeholders" samenvatting={stakeholders ? tel(stakeholders.length, 'stakeholder', 'stakeholders') : undefined}>
        <StakeholderTab scopeType="initiatief" scopeId={initiatief.id} readOnly={!canEdit} />
      </InstellingenBlok>
    </nldd-container>
  );
}

/**
 * Het team: iedereen die dit initiatief kan zien, direct lid of via een
 * gekoppelde eenheid. Dit is de lijst die telt voor het casuswerk: alleen
 * deze mensen zien casussen, onderzoeksvragen en taken, en alleen zij zijn
 * te kiezen op een taak of in een casusteam. De backend bewaakt dat.
 */
function Team({ initiatief }: { initiatief: InitiatiefDetail }) {
  const { data: personen, isLoading } = useInitiatiefPersonen(initiatief.id);
  const mensen = (personen ?? []).filter((p) => !p.is_agent);

  return (
    <nldd-container gap="8">
      <nldd-text size="xs" color="secondary">
        <p>
          Alleen deze mensen zien de casussen, onderzoeksvragen en taken van dit initiatief, en alleen zij zijn
          te kiezen op een taak of in een casusteam. Iemand erbij? Voeg die hieronder toe als lid, of via een
          eenheid.
        </p>
      </nldd-text>
      {isLoading ? (
        <nldd-text size="sm" color="secondary"><p>Laden...</p></nldd-text>
      ) : mensen.length === 0 ? (
        <nldd-text size="sm" color="secondary"><p>Nog niemand kan dit initiatief zien.</p></nldd-text>
      ) : (
        <nldd-list type="list" appearance="box-tinted" accessible-label="Team van dit initiatief">
          {mensen.map((p) => (
            <nldd-list-item key={p.id}>
              {/* Naam en functie nemen wat de badges overlaten. */}
              <nldd-text-cell text={p.naam} supporting-text={formatFunctie(p.functie)} width="full" min-width="80px" />
              <nldd-spacer-cell size="8" />
              <nldd-cell>
                <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                  {p.rol && (
                    <Badge color={p.rol === 'eigenaar' ? 'paars' : 'coolgray'}>{INITIATIEF_ROL_LABELS[p.rol] ?? p.rol}</Badge>
                  )}
                  {(p.via_eenheden ?? []).map((naam) => (
                    <Badge key={naam} color="coolgray">via {naam}</Badge>
                  ))}
                </nldd-container>
              </nldd-cell>
            </nldd-list-item>
          ))}
        </nldd-list>
      )}
    </nldd-container>
  );
}

function Members({ initiatief, isEigenaar }: { initiatief: InitiatiefDetail; isEigenaar: boolean }) {
  const addMemberMutation = useAddInitiatiefMember();
  const removeMemberMutation = useRemoveInitiatiefMember();
  const updateRoleMutation = useUpdateInitiatiefMemberRole();
  const { data: allPeople = [] } = usePeople();
  const [addMemberValue, setAddMemberValue] = useState('');

  const eigenaarCount = initiatief.members.filter((m) => m.rol === 'eigenaar').length;

  const availablePeopleOptions = useMemo(() => {
    const memberIds = new Set(initiatief.members.map((m) => m.person_id));
    return allPeople
      .filter((p) => !memberIds.has(p.id) && !p.is_agent)
      .map((p) => ({ value: p.id, label: p.naam }));
  }, [allPeople, initiatief.members]);

  const handleAddMember = async (personId: string) => {
    if (!personId) return;
    await addMemberMutation.mutateAsync({ initiatiefId: initiatief.id, personId });
    setAddMemberValue('');
  };

  const setRole = (personId: string, rol: 'eigenaar' | 'contributor') =>
    updateRoleMutation.mutateAsync({ initiatiefId: initiatief.id, personId, rol });

  // The last eigenaar stays: someone has to be able to manage the initiatief.
  const memberActions = (member: InitiatiefDetail['members'][number]): MenuAction[] => {
    if (member.rol === 'eigenaar') {
      return eigenaarCount > 1
        ? [{ text: 'Maak bijdrager', icon: 'person', onSelect: () => setRole(member.person_id, 'contributor') }]
        : [];
    }
    return [
      { text: 'Maak eigenaar', icon: 'person', onSelect: () => setRole(member.person_id, 'eigenaar') },
      {
        text: 'Verwijderen uit initiatief',
        icon: 'trash',
        destructive: true,
        onSelect: () => removeMemberMutation.mutateAsync({ initiatiefId: initiatief.id, personId: member.person_id }),
      },
    ];
  };

  return (
    <nldd-container gap="8">
      {initiatief.members.length > 0 && (
        <nldd-list type="list" appearance="box-tinted">
          {initiatief.members.map((member) => (
            <nldd-list-item key={member.person_id}>
              <nldd-list-item-segment width="full">
                <nldd-text-cell text={member.person_naam} width="full" min-width="80px" />
                <nldd-spacer-cell size="8" />
                <nldd-cell>
                  <Badge color={member.rol === 'eigenaar' ? 'paars' : 'coolgray'}>
                    {INITIATIEF_ROL_LABELS[member.rol] ?? member.rol}
                  </Badge>
                </nldd-cell>
              </nldd-list-item-segment>
              {isEigenaar && <RowActions rowName={member.person_naam} actions={memberActions(member)} />}
            </nldd-list-item>
          ))}
        </nldd-list>
      )}

      {isEigenaar && (
        <CreatableSelect
          value={addMemberValue}
          onChange={(val) => {
            setAddMemberValue(val);
            if (val) handleAddMember(val);
          }}
          options={availablePeopleOptions}
          placeholder="Lid toevoegen..."
          emptyMessage="Geen personen gevonden"
        />
      )}
    </nldd-container>
  );
}

function Eenheden({ initiatief, isEigenaar }: { initiatief: InitiatiefDetail; isEigenaar: boolean }) {
  const addEenheidMutation = useAddInitiatiefEenheid();
  const removeEenheidMutation = useRemoveInitiatiefEenheid();
  const updateEenheidRolMutation = useUpdateInitiatiefEenheidRol();
  const { data: allEenheden = [] } = useOrganisatieFlat();
  const [addEenheidValue, setAddEenheidValue] = useState('');

  const availableEenheidOptions = useMemo(() => {
    const linked = new Set(initiatief.eenheden.map((e) => e.eenheid_id));
    return allEenheden
      .filter((e) => !linked.has(e.id))
      .map((e) => ({ value: e.id, label: e.naam }));
  }, [allEenheden, initiatief.eenheden]);

  const handleAddEenheid = async (eenheidId: string) => {
    if (!eenheidId) return;
    await addEenheidMutation.mutateAsync({ initiatiefId: initiatief.id, eenheidId });
    setAddEenheidValue('');
  };

  const eenheidActions = (eenheid: InitiatiefDetail['eenheden'][number]): MenuAction[] => [
    ...Object.entries(INITIATIEF_ROL_LABELS)
      .filter(([rol]) => rol !== eenheid.rol)
      .map(([rol, label]) => ({
        text: `Maak ${label.toLowerCase()}`,
        icon: 'person',
        onSelect: () =>
          updateEenheidRolMutation.mutateAsync({ initiatiefId: initiatief.id, eenheidId: eenheid.eenheid_id, rol }),
      })),
    {
      text: 'Ontkoppelen',
      icon: 'trash',
      destructive: true,
      onSelect: () => removeEenheidMutation.mutateAsync({ initiatiefId: initiatief.id, eenheidId: eenheid.eenheid_id }),
    },
  ];

  // Without an eigenaar to add one, an empty list is only noise.
  if (!isEigenaar && initiatief.eenheden.length === 0) return null;

  return (
    <nldd-container gap="8">
      <nldd-text size="xs" color="secondary">
        <p>Iedereen in een gekoppelde eenheid krijgt de rol die hier naast de eenheid staat.</p>
      </nldd-text>

      {initiatief.eenheden.length > 0 && (
        <nldd-list type="list" appearance="box-tinted">
          {initiatief.eenheden.map((eenheid) => (
            <nldd-list-item key={eenheid.eenheid_id}>
              <nldd-list-item-segment width="full">
                <nldd-text-cell text={eenheid.eenheid_naam} width="full" min-width="80px" />
                <nldd-spacer-cell size="8" />
                <nldd-cell>
                  <Badge color={eenheid.rol === 'eigenaar' ? 'paars' : 'coolgray'}>
                    {INITIATIEF_ROL_LABELS[eenheid.rol] ?? eenheid.rol}
                  </Badge>
                </nldd-cell>
              </nldd-list-item-segment>
              {isEigenaar && <RowActions rowName={eenheid.eenheid_naam} actions={eenheidActions(eenheid)} />}
            </nldd-list-item>
          ))}
        </nldd-list>
      )}

      {isEigenaar && (
        <CreatableSelect
          value={addEenheidValue}
          onChange={(val) => {
            setAddEenheidValue(val);
            if (val) handleAddEenheid(val);
          }}
          options={availableEenheidOptions}
          placeholder="Eenheid toevoegen..."
          emptyMessage="Geen eenheden gevonden"
        />
      )}
    </nldd-container>
  );
}
