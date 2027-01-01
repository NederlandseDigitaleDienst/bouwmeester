import { useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { PersonName } from '@/components/people/PersonName';
import { PersonRow } from '@/components/people/PersonRow';
import { EldersWerkzaam } from '@/components/organisatie/EldersWerkzaam';
import { useOrganisatieEenheid, useOrganisatiePersonenRecursive } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import { formatOrganisatieType, ORGANISATIE_TYPE_BADGE_COLORS, formatFunctie } from '@/types';
import type { Person, OrganisatieEenheidPersonenGroup } from '@/types';
import { ActionMenu } from '@/components/nldd/ActionMenu';
import { NlddButton } from '@/components/nldd/NlddButton';
import { MattermostLidmaatschapSection } from '@/components/mattermost/MattermostLidmaatschapSection';

/** Org types where the manager role is labeled "Coördinator" instead of "Manager". */
const COORDINATOR_TYPES = new Set(['cluster', 'team']);
const BEWINDSPERSOON_FUNCTIES = new Set(['minister', 'staatssecretaris']);

function managerLabelForType(orgType: string, functie?: string | null): string {
  if (functie && BEWINDSPERSOON_FUNCTIES.has(functie)) return 'Bewindspersoon';
  return COORDINATOR_TYPES.has(orgType) ? 'Coördinator' : 'Manager';
}

/** Everyone in an eenheid and below it. Someone in two teams is there once. */
function everyoneIn(group: OrganisatieEenheidPersonenGroup): Map<string, Person> {
  const people = new Map<string, Person>(group.personen.map((p) => [p.id, p]));
  for (const child of group.children) everyoneIn(child).forEach((p, id) => people.set(id, p));
  return people;
}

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
  const managerId = group.eenheid.manager?.id;
  // The manager first, agents last; the rest keeps its order.
  const rank = (p: Person) => (p.id === managerId ? 0 : p.is_agent ? 2 : 1);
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
              <h4>{`${group.eenheid.naam} (${everyoneIn(group).size})`}</h4>
            </nldd-title>
          )}
          <nldd-list
            appearance={dragOver ? 'box-tinted' : 'simple'}
            accessible-label={`Personen van ${group.eenheid.naam}`}
          >
            {personen.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                role={person.id === managerId ? managerLabelForType(group.eenheid.type, person.functie) : undefined}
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
  selectedId: string;
  onEdit: () => void;
  onDelete: () => void;
  onAddChild: () => void;
  onAddPerson: () => void;
  onAddAgent: () => void;
  /**
   * Set when this stands in the sheet on a phone: the sheet's title bar then
   * carries the name and the actions.
   */
  inSheet?: boolean;
  onDragStartPerson?: (e: React.DragEvent, personId: string) => void;
  onDropPerson?: (personId: string, targetNodeId: string) => void;
}

export function OrganisatieDetail({
  selectedId,
  onEdit,
  onDelete,
  onAddChild,
  onAddPerson,
  onAddAgent,
  inSheet,
  onDragStartPerson,
  onDropPerson,
}: OrganisatieDetailProps) {
  const { data: eenheid, isLoading } = useOrganisatieEenheid(selectedId);
  const { isSuperAdmin, hasPermission, hasAnyPermission } = usePermissions();
  const canEditEenheid = hasAnyPermission('org:create', 'org:manage');
  const { data: personenGroup } = useOrganisatiePersonenRecursive(selectedId);

  const everyone = personenGroup ? [...everyoneIn(personenGroup).values()] : [];
  const totalCount = everyone.length;
  const agentCount = everyone.filter((p) => p.is_agent).length;
  const personenCount = totalCount - agentCount;

  if (isLoading) {
    return <LoadingSpinner padding="48" />;
  }

  if (!eenheid) {
    return <EmptyState icon="apartment-building" title="Eenheid niet gevonden" />;
  }

  return (
    <nldd-container gap="24">
        <nldd-container gap="4">
          {!inSheet && (
            <>
              <nldd-title size="display-4"><h2>{eenheid.naam}</h2></nldd-title>
              <Badge
                color={ORGANISATIE_TYPE_BADGE_COLORS[eenheid.type] || 'coolgray'}
                dot
              >
                {formatOrganisatieType(eenheid.type)}
              </Badge>
            </>
          )}
          {eenheid.manager && (
            <nldd-text size="sm" color="secondary">
              <p><PersonName id={eenheid.manager.id} naam={eenheid.manager.naam} />{eenheid.manager.functie ? `, ${formatFunctie(eenheid.manager.functie)}` : ''}</p>
            </nldd-text>
          )}
          {eenheid.beschrijving && (
            <RichTextDisplay content={eenheid.beschrijving} fallback="" />
          )}
        </nldd-container>

      {/* Externe-data velden uit TOOI/Ministeries.csv/handmatig. */}
      <DetailMetadataGrid
        items={[
          { label: 'Afkorting', value: eenheid.afkorting },
          { label: 'OIN', value: eenheid.oin },
          { label: 'FTE', value: eenheid.fte_aantal },
          { label: 'KvK', value: eenheid.kvk_nummer },
          {
            label: 'Website',
            value: eenheid.website && <nldd-link href={eenheid.website} target="_blank" size="sm" text={eenheid.website} />,
            span: 2,
          },
          {
            label: 'TOOI',
            value: eenheid.tooi_uri && <nldd-link href={eenheid.tooi_uri} target="_blank" size="sm" text={eenheid.tooi_uri} />,
            span: 2,
          },
        ]}
      />

      {/* Action buttons */}
      {!inSheet && (
        <nldd-container layout="wrap" gap="8">
          {canEditEenheid && (
            <NlddButton variant="secondary" size="sm" startIcon="plus" onClick={onAddChild} text="Subeenheid toevoegen" />
          )}
          <NlddButton variant="secondary" size="sm" startIcon="person" onClick={onAddPerson} text="Persoon toevoegen" />
          {canEditEenheid && (
            <NlddButton variant="secondary" size="sm" startIcon="pencil" onClick={onEdit} text="Bewerken" />
          )}
          {(isSuperAdmin || canEditEenheid) && (
            <ActionMenu
              accessibleLabel="Meer acties"
              actions={[
                ...(isSuperAdmin ? [{ text: 'Agent toevoegen', icon: 'sparkles', onSelect: onAddAgent }] : []),
                ...(canEditEenheid
                  ? [{ text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: onDelete }]
                  : []),
              ]}
            />
          )}
        </nldd-container>
      )}

      {/* People — recursive grouped view */}
      <nldd-container gap="12">
        <nldd-title size="display-5">
          <h3>Personen ({personenCount}){agentCount > 0 && ` · Agents (${agentCount})`}</h3>
        </nldd-title>

        {!personenGroup || totalCount === 0 ? (
          <nldd-text size="sm" color="secondary">
            <p>Geen personen of agents gekoppeld aan deze eenheid.</p>
          </nldd-text>
        ) : (
          <nldd-container gap="24">
            <PersonGroupSection
              key={selectedId}
              group={personenGroup}
              isRoot
              onDragStartPerson={onDragStartPerson}
              onDropPerson={onDropPerson}
            />
          </nldd-container>
        )}
      </nldd-container>

      <EldersWerkzaam eenheidId={eenheid.id} />

      <MattermostLidmaatschapSection scope="eenheid" scopeId={eenheid.id} kanBeheren={hasPermission('org:manage')} />
    </nldd-container>
  );
}
