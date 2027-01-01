import { useState } from 'react';
import { DetailSection } from '@/components/common/DetailSection';
import { DingLink } from '@/components/common/DingLink';
import { Koppelingen } from '@/components/common/Koppelingen';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { TekstVeld } from '@/components/common/DetailVelden';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { PersonName } from '@/components/people/PersonName';
import { PersonRow } from '@/components/people/PersonRow';
import { EldersWerkzaam } from '@/components/organisatie/EldersWerkzaam';
import { useOrganisatieElders, useOrganisatiePersonenRecursive, useUpdateOrganisatieEenheid } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import { eldersTekst } from '@/utils/elders';
import { everyoneIn } from '@/utils/mensen';
import { functieVan } from '@/types';
import type { OrganisatieEenheid, Person, OrganisatieEenheidPersonenGroup } from '@/types';
import { MattermostLidmaatschapSection } from '@/components/mattermost/MattermostLidmaatschapSection';

/** Org types where the manager role is labeled "Coördinator" instead of "Manager". */
const COORDINATOR_TYPES = new Set(['cluster', 'team']);
const BEWINDSPERSOON_FUNCTIES = new Set(['minister', 'staatssecretaris']);

function managerLabelForType(orgType: string, functie?: string | null): string {
  if (functie && BEWINDSPERSOON_FUNCTIES.has(functie)) return 'Bewindspersoon';
  return COORDINATOR_TYPES.has(orgType) ? 'Coördinator' : 'Manager';
}

/** The field above them: "Manager" for one, "Managers" for more. */
export function managersLabel(orgType: string, managers: Pick<Person, 'functie'>[]): string {
  const label = managerLabelForType(orgType, managers[0]?.functie);
  if (managers.length < 2) return label;
  return label === 'Bewindspersoon' ? 'Bewindspersonen' : label === 'Manager' ? 'Managers' : 'Coördinatoren';
}

/** What someone is called in this eenheid, before what they do in general. */
const titelHier = (p: Person) => functieVan(p.functietitel ? { functietitel: p.functietitel } : p);

interface PersonGroupSectionProps {
  group: OrganisatieEenheidPersonenGroup;
  isRoot?: boolean;
  onDragStartPerson?: (e: React.DragEvent, personId: string) => void;
  onDropPerson?: (personId: string, targetNodeId: string) => void;
}

/**
 * The people of an eenheid and everything under it as plain lists, one per
 * eenheid under its name. Every list also takes a person dragged to it.
 */
function PersonGroupSection({ group, isRoot = false, onDragStartPerson, onDropPerson }: PersonGroupSectionProps) {
  const [dragOver, setDragOver] = useState(false);
  const managerIds = new Set(group.eenheid.managers?.map((p) => p.id));
  // Who lead it first, agents last; the rest keeps its order.
  const rank = (p: Person) => (managerIds.has(p.id) ? 0 : p.is_agent ? 2 : 1);
  const personen = [...group.personen].sort((a, b) => rank(a) - rank(b));

  const handleDragOver = (e: React.DragEvent) => {
    if (!onDropPerson) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOver(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    // Only when it leaves the list, not when it goes on to a row in it.
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const personId = e.dataTransfer.getData('application/person-id');
    if (personId) onDropPerson?.(personId, group.eenheid.id);
  };

  return (
    <>
      {personen.length > 0 && (
        <nldd-container gap="4" onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
          {!isRoot && (
            <nldd-title size="display-6">
              <h4><DingLink ding={{ soort: 'eenheid', id: group.eenheid.id }} naam={`${group.eenheid.naam} (${everyoneIn(group).size})`} size="inherit" /></h4>
            </nldd-title>
          )}
          <nldd-list
            appearance={dragOver ? 'box-tinted' : 'simple'}
            accessible-label={`Personen van ${group.eenheid.naam}`}
          >
            {personen.map((person) => (
              <PersonRow
                key={person.id}
                person={managerIds.has(person.id) && person.functietitel ? { ...person, functie: null } : person}
                role={managerIds.has(person.id) ? managerLabelForType(group.eenheid.type, person.functie) : undefined}
                onDragStart={onDragStartPerson}
              />
            ))}
          </nldd-list>
        </nldd-container>
      )}
      {group.children.map((child) => (
        <PersonGroupSection
          key={child.eenheid.id}
          group={child}
          onDragStartPerson={onDragStartPerson}
          onDropPerson={onDropPerson}
        />
      ))}
    </>
  );
}

interface OrganisatieDetailProps {
  eenheid: OrganisatieEenheid;
  canEdit: boolean;
  /** Where it hangs, from the top down, and how to open one of those. */
  erboven: Pick<OrganisatieEenheid, 'id' | 'naam' | 'bron'>[];
  onOpen: (eenheidId: string) => void;
  /** The form to link a Mattermost team is open. */
  teamKoppelen: boolean;
  onTeamGekoppeld: () => void;
  onDragStartPerson?: (e: React.DragEvent, personId: string) => void;
  onDropPerson?: (personId: string, targetNodeId: string) => void;
}

/** What stands in the window of an eenheid: its data, its people and its channels. */
export function OrganisatieDetail({ eenheid, canEdit, erboven, onOpen, teamKoppelen, onTeamGekoppeld, onDragStartPerson, onDropPerson }: OrganisatieDetailProps) {
  const { hasPermission } = usePermissions();
  const update = useUpdateOrganisatieEenheid();
  const { data: personenGroup } = useOrganisatiePersonenRecursive(eenheid.id);

  const managers = eenheid.managers ?? [];
  const hier = new Map(personenGroup?.personen.map((p) => [p.id, p]));
  const everyone = personenGroup ? [...everyoneIn(personenGroup).values()] : [];
  const totalCount = everyone.length;
  const agentCount = everyone.filter((p) => p.is_agent).length;
  const personenCount = totalCount - agentCount;
  const idsHier = new Set(everyone.map((p) => p.id));
  const { data: plekkenElders = [] } = useOrganisatieElders(eenheid.id);
  const alleenElders = new Set(plekkenElders.map((p) => p.person_id).filter((id) => !idsHier.has(id))).size;

  return (
    <>
      <DetailMetadataGrid
        items={[
          {
            label: 'Onderdeel van',
            value: erboven.length > 0 && (
              <nldd-container layout="wrap" gap="4" vertical-alignment="center">
                {erboven.map((ouder, i) => (
                  // Arrow and name stay together, so a new line starts with the arrow.
                  <nldd-container key={ouder.id} layout="row" width="fit-content" gap="4" vertical-alignment="center">
                    {i > 0 && <nldd-icon icon="chevron-right" size="16" color="secondary" aria-hidden="true" />}
                    {/* A heading such as "ZBO's en agentschappen" only the tree knows: there is nothing to open. */}
                    {ouder.bron === 'synthetisch'
                      ? <nldd-text><span>{ouder.naam}</span></nldd-text>
                      : <NlddActionText text={ouder.naam} onClick={() => onOpen(ouder.id)} />}
                  </nldd-container>
                ))}
              </nldd-container>
            ),
            span: 2,
          },
          {
            label: managersLabel(eenheid.type, managers),
            value: managers.length > 0 && (
              <nldd-container gap="4">
                {managers.map((p) => {
                  // Each their own title here, such as programmadirecteur; the rights are the same.
                  const titel = titelHier(hier.get(p.id) ?? p);
                  return (
                    <nldd-text key={p.id}>
                      <span>
                        <PersonName id={p.id} naam={p.naam} />
                        {titel && ` · ${titel}`}
                      </span>
                    </nldd-text>
                  );
                })}
              </nldd-container>
            ),
            span: managers.length > 1 ? 2 : 1,
          },
          { label: 'Afkorting', value: eenheid.afkorting },
          { label: 'OIN', value: eenheid.oin },
          { label: 'FTE', value: eenheid.fte_aantal },
          { label: 'KvK', value: eenheid.kvk_nummer },
          {
            label: 'Website',
            value: eenheid.website && <nldd-link href={eenheid.website} target="_blank" size="sm" text={eenheid.website.replace(/^https?:\/\/(www\.)?|\/$/g, '')} />,
            span: 2,
          },
          {
            label: 'TOOI',
            value: eenheid.tooi_uri && <nldd-link href={eenheid.tooi_uri} target="_blank" size="sm" text={eenheid.tooi_uri.split('/').pop()} />,
            span: 2,
          },
        ]}
      />

      <TekstVeld
        label="Beschrijving"
        placeholder="Waar gaat deze eenheid over?"
        tekst={eenheid.beschrijving ?? ''}
        bezig={update.isPending}
        vast={!canEdit}
        onOpslaan={(beschrijving) => update.mutateAsync({ id: eenheid.id, data: { beschrijving } })}
      />

      <DetailSection title={[`Personen (${personenCount})`, agentCount > 0 && `Agents (${agentCount})`, eldersTekst(alleenElders, personenCount)].filter(Boolean).join(' · ')}>
        {!personenGroup || totalCount === 0 ? (
          <nldd-text size="sm" color="secondary">
            <p>Geen personen of agents gekoppeld aan deze eenheid.</p>
          </nldd-text>
        ) : (
          <nldd-container gap="24">
            <PersonGroupSection
              key={eenheid.id}
              group={personenGroup}
              isRoot
              onDragStartPerson={onDragStartPerson}
              onDropPerson={onDropPerson}
            />
          </nldd-container>
        )}
      </DetailSection>

      <EldersWerkzaam eenheidId={eenheid.id} hier={idsHier} />

      <Koppelingen van="organisatie" id={eenheid.id} naam={eenheid.naam} />

      <MattermostLidmaatschapSection scope="eenheid" scopeId={eenheid.id} kanBeheren={hasPermission('org:manage')} koppelen={teamKoppelen} onKlaar={onTeamGekoppeld} />
    </>
  );
}
