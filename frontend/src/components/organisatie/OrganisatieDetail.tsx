import { useState, useCallback } from 'react';
import { Badge } from '@/components/common/Badge';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { PersonCardExpandable } from '@/components/people/PersonCardExpandable';
import { PersonRow } from '@/components/people/PersonRow';
import { EldersWerkzaam } from '@/components/organisatie/EldersWerkzaam';
import { useOrganisatieEenheid, useOrganisatiePersonenRecursive } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import { formatOrganisatieType, ORGANISATIE_TYPE_BADGE_COLORS, formatFunctie } from '@/types';
import type { Person, OrganisatieEenheidPersonenGroup } from '@/types';
import { ActionMenu } from '@/components/nldd/ActionMenu';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { MattermostLidmaatschapSection } from '@/components/mattermost/MattermostLidmaatschapSection';

/** Org types where the manager role is labeled "Coördinator" instead of "Manager". */
const COORDINATOR_TYPES = new Set(['cluster', 'team']);
const BEWINDSPERSOON_FUNCTIES = new Set(['minister', 'staatssecretaris']);

function managerLabelForType(orgType: string, functie?: string | null): string {
  if (functie && BEWINDSPERSOON_FUNCTIES.has(functie)) return 'Bewindspersoon';
  return COORDINATOR_TYPES.has(orgType) ? 'Coördinator' : 'Manager';
}

function countAllPersonen(group: OrganisatieEenheidPersonenGroup): number {
  return group.personen.length + group.children.reduce((sum, child) => sum + countAllPersonen(child), 0);
}

function countAgents(group: OrganisatieEenheidPersonenGroup): number {
  return group.personen.filter((p) => p.is_agent).length + group.children.reduce((sum, child) => sum + countAgents(child), 0);
}

function hasAnyPersonen(group: OrganisatieEenheidPersonenGroup): boolean {
  return group.personen.length > 0 || group.children.some(hasAnyPersonen);
}

interface PersonGroupSectionProps {
  group: OrganisatieEenheidPersonenGroup;
  isRoot: boolean;
  /** Below another group that already draws the box. */
  nested?: boolean;
  onEditPerson: (person: Person) => void;
  onDragStartPerson?: (e: React.DragEvent, person: Person) => void;
  onDropPerson?: (personId: string, targetNodeId: string) => void;
}

function PersonGroupSection({ group, isRoot, nested, onEditPerson, onDragStartPerson, onDropPerson }: PersonGroupSectionProps) {
  const [expanded, setExpanded] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const totalCount = countAllPersonen(group);
  const managerId = group.eenheid.manager?.id;

  // Split people into manager (shown first with distinct style) and others
  const managerPerson = managerId ? group.personen.find((p) => p.id === managerId) : null;
  const otherPersonen = (managerId ? group.personen.filter((p) => p.id !== managerId) : group.personen)
    .slice()
    .sort((a, b) => {
      if (a.is_agent === b.is_agent) return 0;
      return a.is_agent ? 1 : -1;
    });

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (!onDropPerson) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    setDragOver(true);
  }, [onDropPerson]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    // Only clear if we're actually leaving this element (not entering a child)
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    if (!onDropPerson) return;
    const personId = e.dataTransfer.getData('application/person-id');
    if (personId) {
      onDropPerson(personId, group.eenheid.id);
    }
  }, [onDropPerson, group.eenheid.id]);

  // Hide groups with no people in entire subtree
  if (!hasAnyPersonen(group)) return null;

  if (isRoot) {
    return (
      <nldd-container
        gap="8"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Manager at root level (shown first, distinct style) */}
        {managerPerson && (
          <PersonCardExpandable
            person={managerPerson}
            onEditPerson={onEditPerson}
            onDragStartPerson={onDragStartPerson}
            isManager
            managerLabel={managerLabelForType(group.eenheid.type, managerPerson.functie)}
            showPlacementActions
          />
        )}

        {/* Direct people at root level */}
        {otherPersonen.map((person) => (
          <PersonCardExpandable
            key={person.id}
            person={person}
            onEditPerson={onEditPerson}
            onDragStartPerson={onDragStartPerson}
            showPlacementActions
          />
        ))}

        {/* Child groups */}
        {group.children.map((child) => (
          <PersonGroupSection
            key={child.eenheid.id}
            group={child}
            isRoot={false}
            onEditPerson={onEditPerson}
            onDragStartPerson={onDragStartPerson}
            onDropPerson={onDropPerson}
          />
        ))}
      </nldd-container>
    );
  }

  const content = (
    <>
      <nldd-list appearance="simple" accessible-label={group.eenheid.naam}>
        <NlddListItemButton size="sm" expanded={expanded} selected={nested && dragOver} onClick={() => setExpanded(!expanded)}>
          <nldd-icon-cell icon="chevron-right" size="16" disclosure />
          <nldd-spacer-cell size="8" />
          <nldd-text-cell
            text={`**${group.eenheid.naam}** (${totalCount})`}
            supporting-text={formatOrganisatieType(group.eenheid.type)}
          />
        </NlddListItemButton>
      </nldd-list>

      {expanded && (
          <nldd-container gap="8">
            {/* Manager at top of group */}
            {managerPerson && (
              <PersonCardExpandable
                person={managerPerson}
                onEditPerson={onEditPerson}
                onDragStartPerson={onDragStartPerson}
                isManager
                managerLabel={managerLabelForType(group.eenheid.type, managerPerson.functie)}
                showPlacementActions
              />
            )}

            {/* Direct people */}
            {otherPersonen.map((person) => (
              <PersonCardExpandable
                key={person.id}
                person={person}
                onEditPerson={onEditPerson}
                onDragStartPerson={onDragStartPerson}
                showPlacementActions
              />
            ))}

            {/* Nested child groups */}
            {group.children.map((child) => (
              <PersonGroupSection
                key={child.eenheid.id}
                group={child}
                isRoot={false}
                nested
                onEditPerson={onEditPerson}
                onDragStartPerson={onDragStartPerson}
                onDropPerson={onDropPerson}
              />
            ))}
          </nldd-container>
      )}
    </>
  );
  const drop = { onDragOver: handleDragOver, onDragLeave: handleDragLeave, onDrop: handleDrop };

  // Only the first level has a box; a box in a box in a box reads as nothing.
  // Below it a unit is a heading, which also shows where a dragged person lands.
  return nested ? (
    <nldd-container gap="8" {...drop}>{content}</nldd-container>
  ) : (
    <nldd-box background={dragOver ? 'accent-tinted' : 'tinted'} {...drop}>
      <nldd-container gap="8" padding="8">{content}</nldd-container>
    </nldd-box>
  );
}

/** The person with this id, anywhere in the group or below it. */
export function findPersonInGroup(group: OrganisatieEenheidPersonenGroup, id: string): Person | undefined {
  const here = group.personen.find((p) => p.id === id);
  if (here) return here;
  for (const child of group.children) {
    const found = findPersonInGroup(child, id);
    if (found) return found;
  }
  return undefined;
}

/**
 * The people of an eenheid and everything under it as plain lists, one per
 * eenheid, for the sheet on a phone. Nested boxes with cards leave the names
 * half the width there.
 */
function PersonGroupLists({ group, onOpenPerson, isRoot = true }: {
  group: OrganisatieEenheidPersonenGroup;
  onOpenPerson: (person: Person) => void;
  isRoot?: boolean;
}) {
  const managerId = group.eenheid.manager?.id;
  // The manager first, agents last; the rest keeps its order.
  const rank = (p: Person) => (p.id === managerId ? 0 : p.is_agent ? 2 : 1);
  const personen = [...group.personen].sort((a, b) => rank(a) - rank(b));
  return (
    <>
      {personen.length > 0 && (
        <nldd-container gap="4">
          {!isRoot && (
            <nldd-title size="display-6">
              <h4>{group.eenheid.naam}</h4>
            </nldd-title>
          )}
          <nldd-list accessible-label={`Personen van ${group.eenheid.naam}`}>
            {personen.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                role={person.id === managerId ? managerLabelForType(group.eenheid.type, person.functie) : undefined}
                onClick={() => onOpenPerson(person)}
              />
            ))}
          </nldd-list>
        </nldd-container>
      )}
      {group.children.map((child) => (
        <PersonGroupLists key={child.eenheid.id} group={child} onOpenPerson={onOpenPerson} isRoot={false} />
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
  onEditPerson: (person: Person) => void;
  /**
   * Set when this stands in the sheet on a phone: the sheet's title bar then
   * carries the name and the actions, and a person opens in the same sheet.
   */
  onOpenPerson?: (person: Person) => void;
  onDragStartPerson?: (e: React.DragEvent, person: Person) => void;
  onDropPerson?: (personId: string, targetNodeId: string) => void;
}

export function OrganisatieDetail({
  selectedId,
  onEdit,
  onDelete,
  onAddChild,
  onAddPerson,
  onAddAgent,
  onEditPerson,
  onOpenPerson,
  onDragStartPerson,
  onDropPerson,
}: OrganisatieDetailProps) {
  const { data: eenheid, isLoading } = useOrganisatieEenheid(selectedId);
  const { isSuperAdmin, hasPermission, hasAnyPermission } = usePermissions();
  const canEditEenheid = hasAnyPermission('org:create', 'org:manage');
  const { data: personenGroup } = useOrganisatiePersonenRecursive(selectedId);

  const totalCount = personenGroup ? countAllPersonen(personenGroup) : 0;
  const agentCount = personenGroup ? countAgents(personenGroup) : 0;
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
          {!onOpenPerson && (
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
              <p>{eenheid.manager.naam}{eenheid.manager.functie ? `, ${formatFunctie(eenheid.manager.functie)}` : ''}</p>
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
      {!onOpenPerson && (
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
        ) : onOpenPerson ? (
          <nldd-container gap="24">
            <PersonGroupLists group={personenGroup} onOpenPerson={onOpenPerson} />
          </nldd-container>
        ) : (
          <PersonGroupSection
            group={personenGroup}
            isRoot={true}
            onEditPerson={onEditPerson}
            onDragStartPerson={onDragStartPerson}
            onDropPerson={onDropPerson}
          />
        )}
      </nldd-container>

      <EldersWerkzaam eenheidId={eenheid.id} />

      <MattermostLidmaatschapSection scope="eenheid" scopeId={eenheid.id} kanBeheren={hasPermission('org:manage')} />
    </nldd-container>
  );
}
