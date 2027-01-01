import { useCallback, useRef } from 'react';
import { useNlddEvent } from '@/components/nldd/events';
import { StilstandRegel } from '@/components/common/StilstandRegel';
import { isStilstand } from '@/components/common/stilstand';
import { useIntent } from '@/hooks/useIntent';
import { usePrepareLead } from '@/hooks/usePrepare';
import { isOverdue, formatDateShort } from '@/utils/dates';
import { LeadStage } from '@/types';
import type { Lead } from '@/types';

interface LeadCardProps {
  lead: Lead;
  onClick: () => void;
}

export function LeadCard({ lead, onClick }: LeadCardProps) {
  const ref = useRef<HTMLElement>(null);
  const handleClick = useCallback(() => onClick(), [onClick]);
  useNlddEvent(ref, 'click', handleClick);
  const prepare = usePrepareLead();
  useIntent(ref, () => prepare(lead.id));

  const overdue = lead.next_action_date && isOverdue(lead.next_action_date);
  const isInbox = lead.stage === LeadStage.INBOX;
  const contacts = lead.contact_names ?? [];
  const hasFunnelScores =
    lead.score_strategisch != null &&
    lead.score_politiek != null &&
    lead.score_positie != null;

  return (
    <nldd-card ref={ref} button accessible-label={lead.title} data-lead-id={lead.id}>
      <nldd-container gap="6" padding="12">
        <nldd-text size="sm" weight="bold">
          <span>{lead.title}</span>
        </nldd-text>

        {lead.organization && (
          <nldd-text size="xs" color="secondary">
            <span>{lead.organisatie_eenheid?.naam ?? lead.organization}</span>
          </nldd-text>
        )}

        {isStilstand(lead.stage) && (
          <StilstandRegel
            soort={lead.stage}
            door={lead.stilstand_door}
            reden={lead.stilstand_reden}
            verwachtTerug={lead.stilstand_verwacht_terug}
            uitkomst={lead.uitkomst}
          />
        )}

        {lead.tags.length > 0 && (
          <nldd-container layout="wrap" gap="4">
            {lead.tags.slice(0, 3).map((tag) => (
              <nldd-tag key={tag} text={tag} color="neutral" size="sm" />
            ))}
            {lead.tags.length > 3 && (
              <nldd-text size="xs" color="secondary">
                <p>+{lead.tags.length - 3}</p>
              </nldd-text>
            )}
          </nldd-container>
        )}

        <nldd-container layout="wrap" gap="8" vertical-alignment="center">
          {isInbox ? (
            lead.brought_by && (
              <nldd-text size="xs" color="secondary">
                <span>via {lead.brought_by.naam}</span>
              </nldd-text>
            )
          ) : (
            <>
              {lead.assignee && (
                <nldd-text size="xs" color="secondary">
                  <span>{lead.assignee.naam}</span>
                </nldd-text>
              )}
              {contacts.length > 0 && (
                <nldd-container layout="row" width="fit-content" gap="2" vertical-alignment="center" title={contacts.join(', ')}>
                  <nldd-icon icon="users" size="16" aria-hidden="true" />
                  <nldd-text size="xs" color="secondary">
                    <span>{contacts[0]}
                    {contacts.length > 1 && ` +${contacts.length - 1}`}</span>
                  </nldd-text>
                </nldd-container>
              )}
            </>
          )}

          {lead.next_action_date && (
            <nldd-container layout="row" width="fit-content" gap="2" vertical-alignment="center">
              <nldd-icon icon="calendar" size="16" aria-hidden="true" />
              <nldd-text size="xs" color={overdue ? 'critical' : 'secondary'} weight={overdue ? 'medium' : 'regular'}>
                <p>{formatDateShort(lead.next_action_date)}</p>
              </nldd-text>
            </nldd-container>
          )}

          {lead.attachment_count > 0 && (
            <nldd-container layout="row" width="fit-content" gap="2" vertical-alignment="center">
              <nldd-icon icon="paperclip" size="16" aria-hidden="true" />
              <nldd-text size="xs" color="secondary"><p>{lead.attachment_count}</p></nldd-text>
            </nldd-container>
          )}

          {hasFunnelScores && (
            <nldd-text
              size="xs"
              color="secondary"
              title={`Strategisch ${lead.score_strategisch} · Politiek ${lead.score_politiek} · Positie ${lead.score_positie}`}
            >
              <p>{lead.score_strategisch}·{lead.score_politiek}·{lead.score_positie}</p>
            </nldd-text>
          )}
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}
