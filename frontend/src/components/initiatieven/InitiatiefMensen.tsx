import { useMemo, useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { DetailSection } from '@/components/common/DetailSection';
import { KiesVenster } from '@/components/common/KiesVenster';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import type { MenuAction } from '@/components/nldd/ActionMenu';
import { NlddButton } from '@/components/nldd/NlddButton';
import { RowActions } from '@/components/nldd/RowActions';
import { PersonRow } from '@/components/people/PersonRow';
import {
  useAddInitiatiefMember,
  useRemoveInitiatiefMember,
  useAddInitiatiefEenheid,
  useRemoveInitiatiefEenheid,
  useUpdateInitiatiefEenheidRol,
  useInitiatiefPersonen,
} from '@/hooks/useInitiatieven';
import { useOpenDing } from '@/hooks/useOpenDing';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { usePeople } from '@/hooks/usePeople';
import { usePermissions } from '@/hooks/usePermissions';
import { formatFunctie, INITIATIEF_ROL_LABELS, type InitiatiefDetail } from '@/types';
import { eenheidNaam, eenheidOptie } from '@/utils/eenheid';
import { InitiatiefBelanghebbenden } from './InitiatiefBelanghebbenden';
import { RolVenster } from './RolVenster';
import { gewoneRol, teamVan, type TeamLid } from './team';

/** Werkt het initiatief met rollen: wie welke rol heeft, en iemands werk openen. */
export interface PerPersoon {
  /** Rolnamen per persoon. */
  rollen: Map<string, string[]>;
  onKies: (personId: string) => void;
}

const rolOpties = (...rollen: string[]) => rollen.map((value) => ({ value, label: INITIATIEF_ROL_LABELS[value] }));

function RolLabel({ rol }: { rol: string }) {
  return <Badge color={rol === 'eigenaar' ? 'paars' : 'coolgray'}>{INITIATIEF_ROL_LABELS[rol] ?? rol}</Badge>;
}

/**
 * The "Mensen" tab: who works on the initiatief (people and eenheden, which
 * both grant access) and who has a stake in it (belanghebbenden, which grant
 * nothing). Only an eigenaar changes who belongs to it; contributors can
 * assess belanghebbenden.
 */
export function InitiatiefMensen({ initiatief, perPersoon }: { initiatief: InitiatiefDetail; perPersoon?: PerPersoon }) {
  const isEigenaar = initiatief.access_level === 'eigenaar';
  const canEdit = isEigenaar || initiatief.access_level === 'contributor';
  const { data: personen, isLoading, isError, refetch } = useInitiatiefPersonen(initiatief.id);
  const team = useMemo(() => teamVan(initiatief, personen ?? []), [initiatief, personen]);

  return (
    <nldd-container gap="32" sm-gap="24">
      {isLoading ? <LoadingSpinner padding="32" /> : isError ? <LoadError what="Het team" onRetry={refetch} /> : (
        <Team initiatief={initiatief} team={team} isEigenaar={isEigenaar} perPersoon={perPersoon} />
      )}
      {(isEigenaar || initiatief.eenheden.length > 0) && <Eenheden initiatief={initiatief} team={team} isEigenaar={isEigenaar} />}
      <InitiatiefBelanghebbenden initiatiefId={initiatief.id} canEdit={canEdit} />
    </nldd-container>
  );
}

/**
 * Het team: iedereen die dit initiatief kan zien, direct lid of via een
 * gekoppelde eenheid. Dit is de lijst die telt voor het casuswerk: alleen
 * deze mensen zien casussen, onderzoeksvragen en taken, en alleen zij zijn
 * te kiezen op een taak of in een casusteam. De backend bewaakt dat.
 */
function Team({ initiatief, team, isEigenaar, perPersoon }: { initiatief: InitiatiefDetail; team: TeamLid[]; isEigenaar: boolean; perPersoon?: PerPersoon }) {
  const addMember = useAddInitiatiefMember();
  const removeMember = useRemoveInitiatiefMember();
  const { data: allPeople = [] } = usePeople();
  const [adding, setAdding] = useState(false);
  const [rolVan, setRolVan] = useState<TeamLid | null>(null);

  // The last eigenaar stays: someone has to be able to manage the initiatief.
  // An eenheid counts too, as it does for the backend.
  const eigenaarCount = [...initiatief.members, ...initiatief.eenheden].filter((m) => m.rol === 'eigenaar').length;
  const isLaatsteEigenaar = (lid: TeamLid) => lid.eigenRol === 'eigenaar' && eigenaarCount === 1;

  // Wie via een eenheid meedoet, staat er al; een eigen rol gaat via het menu van de rij.
  const options = useMemo(() => {
    const inTeam = new Set(team.map((lid) => lid.id));
    return allPeople
      .filter((p) => !inTeam.has(p.id) && !p.is_agent)
      .map((p) => ({ value: p.id, label: p.naam, description: formatFunctie(p.functie) }));
  }, [allPeople, team]);

  // Voor iedereen hetzelfde menu, ook voor wie alleen via een eenheid meedoet.
  const acties = (lid: TeamLid): MenuAction[] => [
    { text: 'Rol wijzigen', icon: 'person', onSelect: () => setRolVan(lid) },
    // Wie via een eenheid meedoet, gaat pas uit het team met de eenheid.
    ...(lid.via.length === 0 && !isLaatsteEigenaar(lid) ? [{
      text: 'Verwijder uit team',
      icon: 'trash',
      destructive: true,
      onSelect: () => removeMember.mutate({ initiatiefId: initiatief.id, personId: lid.id }),
    }] : []),
  ];

  const gewoon = gewoneRol(team);
  const iedereen = team.every((lid) => lid.rol === gewoon);
  const rolUitleg = iedereen
    ? `Iedereen in het team is ${INITIATIEF_ROL_LABELS[gewoon].toLowerCase()}.`
    : `Wie geen label heeft, is ${INITIATIEF_ROL_LABELS[gewoon].toLowerCase()}.`;

  // Hoe iemand erbij kwam, alleen waar dat per persoon verschilt.
  const herkomst = (lid: TeamLid) => {
    if (initiatief.eenheden.length === 0) return null;
    if (lid.via.length === 0) return 'los toegevoegd';
    return initiatief.eenheden.length > 1 ? `via ${lid.via.join(' en ')}` : null;
  };

  return (
    <DetailSection
      onPage
      title="Team"
      count={team.length}
      action={isEigenaar && (
        <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" text="Toevoegen" accessibleLabel="Persoon toevoegen aan het team" onClick={() => setAdding(true)} />
      )}
    >
      <nldd-text size="sm" color="secondary">
        <p>Alleen het team ziet de casussen, vragen en taken. Een eigenaar bepaalt ook wie erbij hoort.{team.length > 0 && ` ${rolUitleg}`}</p>
      </nldd-text>
      {team.length > 0 && (
        <Lijst rijen={team} label="Team van dit initiatief" wat="mensen">
          {(lid) => {
            const menu: MenuAction[] = [
              ...(perPersoon ? [{ text: 'Werk in dit initiatief', icon: 'bullet-list', onSelect: () => perPersoon.onKies(lid.id) }] : []),
              ...(isEigenaar ? acties(lid) : []),
            ];
            return (
              <PersonRow
                key={lid.id}
                person={lid.persoon}
                details={[...(perPersoon?.rollen.get(lid.id) ?? []), herkomst(lid)]}
                status={lid.rol !== gewoon && <RolLabel rol={lid.rol} />}
              >
                {menu.length > 0 && <RowActions rowName={lid.naam} actions={menu} />}
              </PersonRow>
            );
          }}
        </Lijst>
      )}
      {rolVan && (
        <RolVenster
          initiatiefId={initiatief.id}
          lid={rolVan}
          laatsteEigenaar={isLaatsteEigenaar(rolVan)}
          onClose={() => setRolVan(null)}
        />
      )}
      {adding && (
        <KiesVenster
          title="Persoon toevoegen"
          label="Persoon"
          placeholder="Kies een persoon"
          verplicht="Er moet een persoon gekozen zijn."
          options={options}
          rollen={rolOpties('contributor', 'eigenaar')}
          loading={addMember.isPending}
          onClose={() => setAdding(false)}
          onAdd={(personId, rol) => addMember.mutateAsync({ initiatiefId: initiatief.id, personId, rol })}
        />
      )}
    </DetailSection>
  );
}

function Eenheden({ initiatief, team, isEigenaar }: { initiatief: InitiatiefDetail; team: TeamLid[]; isEigenaar: boolean }) {
  const addEenheid = useAddInitiatiefEenheid();
  const removeEenheid = useRemoveInitiatiefEenheid();
  const updateRol = useUpdateInitiatiefEenheidRol();
  const { data: allEenheden = [] } = useOrganisatieFlat();
  const { hasPermission } = usePermissions();
  const { open } = useOpenDing();
  const [adding, setAdding] = useState(false);

  const onderdeelVan = useMemo(() => new Map(allEenheden.map((e) => [e.id, e.onderdeel_van])), [allEenheden]);
  const options = useMemo(() => {
    const linked = new Set(initiatief.eenheden.map((e) => e.eenheid_id));
    return allEenheden.filter((e) => !linked.has(e.id)).map(eenheidOptie);
  }, [allEenheden, initiatief.eenheden]);

  const acties = (eenheid: InitiatiefDetail['eenheden'][number]): MenuAction[] => {
    const ids = { initiatiefId: initiatief.id, eenheidId: eenheid.eenheid_id };
    return [
      ...Object.entries(INITIATIEF_ROL_LABELS)
        .filter(([rol]) => rol !== eenheid.rol)
        .map(([rol, label]) => ({ text: `Maak ${label.toLowerCase()}`, icon: 'person', onSelect: () => updateRol.mutate({ ...ids, rol }) })),
      { text: 'Ontkoppel eenheid', icon: 'trash', destructive: true, onSelect: () => removeEenheid.mutate(ids) },
    ];
  };

  const aantal = (naam: string) => {
    const n = team.filter((lid) => lid.via.includes(naam)).length;
    return n === 1 ? '1 persoon' : `${n} mensen`;
  };

  return (
    <DetailSection
      onPage
      title="Eenheden"
      count={initiatief.eenheden.length}
      action={isEigenaar && (
        <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" text="Toevoegen" accessibleLabel="Eenheid toevoegen" onClick={() => setAdding(true)} />
      )}
    >
      <nldd-text size="sm" color="secondary">
        <p>Wie in een gekoppelde eenheid werkt, hoort vanzelf bij het team.</p>
      </nldd-text>
      {initiatief.eenheden.length > 0 && (
        <Lijst rijen={initiatief.eenheden} label="Eenheden van dit initiatief" wat="eenheden">
          {(eenheid) => (
            <LijstRij
              key={eenheid.eenheid_id}
              titel={eenheidNaam(eenheid.eenheid_naam, onderdeelVan.get(eenheid.eenheid_id))}
              feiten={[INITIATIEF_ROL_LABELS[eenheid.rol] ?? eenheid.rol, aantal(eenheid.eenheid_naam)]}
              onOpen={hasPermission('org:read') ? () => open({ soort: 'eenheid', id: eenheid.eenheid_id }) : undefined}
              acties={isEigenaar ? acties(eenheid) : undefined}
            />
          )}
        </Lijst>
      )}
      {adding && (
        <KiesVenster
          title="Eenheid toevoegen"
          label="Eenheid"
          placeholder="Kies een eenheid"
          verplicht="Er moet een eenheid gekozen zijn."
          options={options}
          rollen={rolOpties('contributor', 'viewer', 'eigenaar')}
          uitleg="Iedereen in de eenheid krijgt deze rol."
          loading={addEenheid.isPending}
          onClose={() => setAdding(false)}
          onAdd={(eenheidId, rol) => addEenheid.mutateAsync({ initiatiefId: initiatief.id, eenheidId, rol })}
        />
      )}
    </DetailSection>
  );
}
