import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/common/Badge';
import { Icon } from '@/components/nldd/Icon';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { useNlddEvent } from '@/components/nldd/events';
import { usePersonSummary, usePersonOrganisaties, useUpdatePersonOrganisatie, useRemovePersonOrganisatie } from '@/hooks/usePeople';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useSamenwerkingsverbandenForPerson } from '@/hooks/useSamenwerkingsverbanden';
import { SAMENWERKINGSVERBAND_TYPE_LABELS, SAMENWERKINGSVERBAND_TYPE_BADGE_COLORS } from '@/types';
import { NODE_TYPE_COLORS, STAKEHOLDER_ROL_LABELS, DIENSTVERBAND_LABELS, PHONE_LABELS, TASK_PRIORITY_LABELS } from '@/types';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { formatDateShort, todayISO } from '@/utils/dates';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import type { Person } from '@/types';

/** Priority -> the five semantic tag colors, for the task dot in the open-tasks list. */
const PRIORITY_DOT_COLORS: Record<string, 'critical' | 'warning' | 'accent' | 'neutral'> = {
  kritiek: 'critical',
  hoog: 'warning',
  normaal: 'accent',
  laag: 'neutral',
};

/**
 * An internal route link (samenwerkingsverband detail) inside a card that
 * expands on click. `nldd-link` renders a real `<a>`; navigation goes through
 * the router instead of a full page load, and the click is stopped before it
 * reaches the card.
 */
function InternalRefLink({ to, text }: { to: string; text: string }) {
  const ref = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const onClick = useCallback(
    (event: Event) => {
      event.stopPropagation();
      const mouse = event as MouseEvent;
      if (mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.altKey || mouse.button === 1) {
        return;
      }
      event.preventDefault();
      navigate(to);
    },
    [navigate, to],
  );
  useNlddEvent(ref, 'click', onClick);
  return <nldd-link ref={ref} href={to} text={text} size="xs" />;
}

interface PersonDetailsProps {
  person: Person;
  /** Show end/delete buttons on placements (only on person/org pages). */
  showPlacementActions?: boolean;
}

/** Everything about a person below their name: contact details, tasks, dossiers, teams. */
export function PersonDetails({ person, showPlacementActions }: PersonDetailsProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const isPhone = useIsPhone();
  const { nodeLabel } = useVocabulary();
  const { openTaskDetail } = useTaskDetail();
  const { openNodeDetail } = useNodeDetail();
  const { data: summary, isLoading: summaryLoading } = usePersonSummary(person.id);
  const { data: placements } = usePersonOrganisaties(person.id);
  const { data: lidmaatschappen } = useSamenwerkingsverbandenForPerson(
    person.id,
  );
  const endPlacement = useUpdatePersonOrganisatie();
  const removePlacement = useRemovePersonOrganisatie();

  return (
    <>
          {/* All emails */}
          {person.emails && person.emails.length > 0 && (
            <nldd-container padding-bottom="12">
              <nldd-container layout="row" gap="4" vertical-alignment="center">
                <Icon name="envelope" size="xs" />
                <nldd-text size="xs" color="secondary" weight="medium"><p>E-mailadressen</p></nldd-text>
              </nldd-container>
              <nldd-container gap="2">
                {person.emails.map((em) => (
                  <nldd-container key={em.id} layout="row" gap="6" vertical-alignment="center">
                    <nldd-link
                      href={`mailto:${em.email}`}
                      size="xs"
                      text={em.email}
                      onClick={(e: React.MouseEvent) => e.stopPropagation()}
                    />
                    {em.is_default && <nldd-icon icon="star" size="16" color="warning" />}
                  </nldd-container>
                ))}
              </nldd-container>
            </nldd-container>
          )}
          {/* All phones */}
          {person.phones && person.phones.length > 0 && (
            <nldd-container padding-bottom="12">
              <nldd-container layout="row" gap="4" vertical-alignment="center">
                <Icon name="at" size="xs" />
                <nldd-text size="xs" color="secondary" weight="medium"><p>Telefoonnummers</p></nldd-text>
              </nldd-container>
              <nldd-container gap="2">
                {person.phones.map((ph) => (
                  <nldd-container key={ph.id} layout="row" gap="6" vertical-alignment="center">
                    <nldd-link
                      href={`tel:${ph.phone_number}`}
                      size="xs"
                      text={ph.phone_number}
                      onClick={(e: React.MouseEvent) => e.stopPropagation()}
                    />
                    <nldd-text size="xs" color="secondary">
                      <p>{PHONE_LABELS[ph.label] || ph.label}</p>
                    </nldd-text>
                    {ph.is_default && <nldd-icon icon="star" size="16" color="warning" />}
                  </nldd-container>
                ))}
              </nldd-container>
            </nldd-container>
          )}
          {summaryLoading ? (
            <LoadingSpinner size="sm" padding="4" />
          ) : summary ? (
            <nldd-container gap="12">
              {/* Tasks section */}
              <nldd-container>
                <nldd-container layout="row" gap="12">
                  <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                    <Icon name="circle" size="xs" />
                    <nldd-text size="xs" color="secondary"><p>{summary.open_task_count} open</p></nldd-text>
                  </nldd-container>
                  <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                    <Icon name="check-mark-circle" size="xs" />
                    <nldd-text size="xs" color="secondary"><p>{summary.done_task_count} afgerond</p></nldd-text>
                  </nldd-container>
                </nldd-container>
                {summary.open_tasks.length > 0 && (
                  <nldd-list appearance="simple" dividers="never" accessible-label="Open taken">
                    {summary.open_tasks.map((task) => (
                      <nldd-list-item
                        key={task.id}
                        button
                        size="sm"
                        onClick={(e: React.MouseEvent) => {
                          e.stopPropagation();
                          openTaskDetail(task.id);
                        }}
                      >
                        <nldd-icon-cell size="16">
                          <nldd-tag
                            size="sm"
                            color={PRIORITY_DOT_COLORS[task.priority] ?? 'neutral'}
                            icon="circle-filled-extra-small"
                            variant="icon"
                            accessible-label={TASK_PRIORITY_LABELS[task.priority] ?? task.priority}
                          />
                        </nldd-icon-cell>
                        <nldd-spacer-cell size="8" />
                        <nldd-text-cell size="sm" text={task.title} />
                        {task.due_date && (
                          <nldd-text-cell
                            size="sm"
                            color="secondary"
                            width="fit-content"
                            text={formatDateShort(task.due_date)}
                          />
                        )}
                      </nldd-list-item>
                    ))}
                  </nldd-list>
                )}
              </nldd-container>

              {/* Stakeholder nodes section */}
              {summary.stakeholder_nodes.length > 0 && (
                <nldd-list appearance="simple" dividers="never" accessible-label="Betrokken dossiers">
                  {summary.stakeholder_nodes.map((node) => (
                    <nldd-list-item
                      key={`${node.node_id}-${node.stakeholder_rol}`}
                      button
                      size="sm"
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation();
                        openNodeDetail(node.node_id);
                      }}
                    >
                      <nldd-icon-cell icon="file-text" size="16" color="secondary" />
                      <nldd-spacer-cell size="8" />
                      <nldd-text-cell
                        size="sm"
                        text={node.node_title}
                        {...(isPhone
                          ? { 'supporting-text': STAKEHOLDER_ROL_LABELS[node.stakeholder_rol] || node.stakeholder_rol }
                          : {})}
                      />
                      <nldd-spacer-cell size="8" />
                      <nldd-cell width="fit-content">
                        <Badge
                          color={NODE_TYPE_COLORS[node.node_type as keyof typeof NODE_TYPE_COLORS] || 'coolgray'}
                        >
                          {nodeLabel(node.node_type)}
                        </Badge>
                      </nldd-cell>
                      {!isPhone && <nldd-spacer-cell size="8" />}
                      {!isPhone && (
                        <nldd-text-cell
                          size="sm"
                          color="secondary"
                          width="fit-content"
                          text={STAKEHOLDER_ROL_LABELS[node.stakeholder_rol] || node.stakeholder_rol}
                        />
                      )}
                    </nldd-list-item>
                  ))}
                </nldd-list>
              )}

              {/* Org placements section */}
              {placements && placements.length > 0 && (
                <nldd-container>
                  <nldd-container layout="row" gap="4" vertical-alignment="center">
                    <Icon name="apartment-building" size="xs" />
                    <nldd-text size="xs" color="secondary" weight="medium"><p>Teams</p></nldd-text>
                  </nldd-container>
                  <nldd-container gap="4">
                    {placements.map((p) => (
                      <nldd-container key={p.id} layout="row" gap="8" vertical-alignment="center">
                        <nldd-text size="xs"><p>{p.organisatie_eenheid_naam}</p></nldd-text>
                        {p.functietitel && (
                          <nldd-text size="xs" color="secondary"><p>{p.functietitel}</p></nldd-text>
                        )}
                        <Badge color="coolgray">
                          {DIENSTVERBAND_LABELS[p.dienstverband] || p.dienstverband}
                        </Badge>
                        {showPlacementActions && (
                          <>
                          <nldd-spacer direction="horizontal" size="flexible" />
                          <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                            {!p.eind_datum && (
                              <NlddIconButtonInline
                                icon="check-mark-circle"
                                accessibleLabel="Team-indeling beëindigen"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  endPlacement.mutate({
                                    personId: person.id,
                                    placementId: p.id,
                                    data: { eind_datum: todayISO() },
                                  });
                                }}
                              />
                            )}
                            {confirmDeleteId === p.id ? (
                              <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                                <nldd-text size="xs" color="critical"><p>Zeker?</p></nldd-text>
                                <InlineButton
                                  text="Ja"
                                  variant="critical-transparent"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removePlacement.mutate(
                                      { personId: person.id, placementId: p.id },
                                      { onSettled: () => setConfirmDeleteId(null) },
                                    );
                                  }}
                                />
                                <InlineButton
                                  text="Nee"
                                  variant="neutral-transparent"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteId(null);
                                  }}
                                />
                              </nldd-container>
                            ) : (
                              <NlddIconButtonInline
                                icon="close"
                                accessibleLabel="Team-indeling verwijderen"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteId(p.id);
                                }}
                              />
                            )}
                          </nldd-container>
                          </>
                        )}
                      </nldd-container>
                    ))}
                  </nldd-container>
                </nldd-container>
              )}

              {/* Samenwerkingsverbanden */}
              {lidmaatschappen && lidmaatschappen.length > 0 && (
                <nldd-container>
                  <nldd-container layout="row" gap="4" vertical-alignment="center">
                    <Icon name="handshake" size="xs" />
                    <nldd-text size="xs" color="secondary" weight="medium"><p>Samenwerkingsverbanden</p></nldd-text>
                  </nldd-container>
                  <nldd-container gap="4">
                    {lidmaatschappen.map((lid) => (
                      <nldd-container key={lid.id} layout="row" gap="8" vertical-alignment="center">
                        <InternalRefLink
                          to={`/samenwerkingsverbanden/${lid.samenwerkingsverband_id}`}
                          text={lid.samenwerkingsverband_naam}
                        />
                        <Badge
                          color={
                            SAMENWERKINGSVERBAND_TYPE_BADGE_COLORS[
                              lid.samenwerkingsverband_type
                            ] ?? 'coolgray'
                          }
                        >
                          {SAMENWERKINGSVERBAND_TYPE_LABELS[
                            lid.samenwerkingsverband_type
                          ] ?? lid.samenwerkingsverband_type}
                        </Badge>
                        {lid.rol && (
                          <nldd-text size="xs" color="secondary"><p>{lid.rol}</p></nldd-text>
                        )}
                      </nldd-container>
                    ))}
                  </nldd-container>
                </nldd-container>
              )}

              {/* No tasks and no nodes */}
              {summary.open_task_count === 0 && summary.done_task_count === 0 && summary.stakeholder_nodes.length === 0 && (!placements || placements.length === 0) && (!lidmaatschappen || lidmaatschappen.length === 0) && (
                <nldd-text size="xs" color="secondary"><p>Geen taken, dossiers of teams.</p></nldd-text>
              )}
            </nldd-container>
          ) : null}
    </>
  );
}

/** Small icon-only action button local to placement rows: neutral, xs, stops
 *  its own click before it reaches the card's expand handler. */
function NlddIconButtonInline({
  icon,
  accessibleLabel,
  onClick,
}: {
  icon: string;
  accessibleLabel: string;
  onClick: (e: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => onClick(e as unknown as React.MouseEvent));
  return (
    <nldd-icon-button
      ref={ref}
      icon={icon}
      appearance="neutral-transparent"
      size="xs"
      accessible-label={accessibleLabel}
    />
  );
}

/** The text-labelled twin of NlddIconButtonInline, for the Ja/Nee confirm on a
 *  placement row: same xs sizing and same click-stopping, transparent so a row
 *  of actions does not become a row of filled blocks. */
function InlineButton({
  text,
  variant,
  onClick,
}: {
  text: string;
  variant: 'critical-transparent' | 'neutral-transparent';
  onClick: (e: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => onClick(e as unknown as React.MouseEvent));
  return <nldd-button ref={ref} text={text} appearance={variant} size="xs" />;
}
