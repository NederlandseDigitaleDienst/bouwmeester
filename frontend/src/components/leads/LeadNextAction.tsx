import { useState } from 'react';
import { DetailSection } from '@/components/common/DetailSection';
import { Input } from '@/components/common/Input';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useUpdateLead } from '@/hooks/useLeads';
import { formatDateLong, isOverdue } from '@/utils/dates';
import type { Lead } from '@/types';

interface LeadNextActionProps {
  lead: Pick<Lead, 'id' | 'next_action' | 'next_action_date'>;
  /** Held by the window: back closes the fields before it closes the lead. */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
}

/**
 * What has to happen next with a lead, and when. This is what changes most
 * often, so it is changed right here and not in the form with every field.
 */
export function LeadNextAction({ lead, editing, onEditingChange }: LeadNextActionProps) {
  const filled = !!lead.next_action || !!lead.next_action_date;

  return (
    <DetailSection
      title="Volgende actie"
      action={
        editing ? undefined : (
          <NlddButton
            variant="neutral-transparent"
            size="sm"
            startIcon={filled ? 'pencil' : 'plus'}
            text={filled ? 'Aanpassen' : 'Toevoegen'}
            onClick={() => onEditingChange(true)}
          />
        )
      }
    >
      {editing ? (
        <NextActionFields lead={lead} onDone={() => onEditingChange(false)} />
      ) : filled ? (
        <nldd-container gap="2">
          {lead.next_action && <nldd-text size="sm"><p>{lead.next_action}</p></nldd-text>}
          {lead.next_action_date && (
            <nldd-text size="sm" color={isOverdue(lead.next_action_date) ? 'critical' : 'secondary'}>
              <p>{formatDateLong(lead.next_action_date)}</p>
            </nldd-text>
          )}
        </nldd-container>
      ) : (
        <nldd-text size="sm" color="secondary"><p>Nog niets afgesproken</p></nldd-text>
      )}
    </DetailSection>
  );
}

function NextActionFields({ lead, onDone }: { lead: LeadNextActionProps['lead']; onDone: () => void }) {
  const [action, setAction] = useState(lead.next_action ?? '');
  const [date, setDate] = useState(lead.next_action_date ?? '');
  const updateLead = useUpdateLead();

  const save = () => {
    if (updateLead.isPending) return;
    updateLead.mutate(
      { id: lead.id, data: { next_action: action.trim() || null, next_action_date: date || null } },
      { onSuccess: onDone },
    );
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <nldd-container gap="12">
        <Input
          label="Wat moet er gebeuren?"
          type="text"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Bijvoorbeeld: terugbellen over de planning"
          autoFocus
        />
        <Input label="Wanneer?" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <nldd-container layout="row" gap="8">
          <NlddButton type="submit" size="sm" loading={updateLead.isPending} text="Bewaar" />
          <NlddButton variant="neutral-transparent" size="sm" onClick={onDone} text="Annuleer" />
        </nldd-container>
      </nldd-container>
    </form>
  );
}
