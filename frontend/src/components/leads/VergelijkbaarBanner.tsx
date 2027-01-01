import { NlddButton } from '@/components/nldd/NlddButton';
import { useCheckDuplicates } from '@/hooks/useLeads';
import type { Lead } from '@/types';

interface Props {
  title: string;
  organization?: string;
  /** Het gekozen initiatief; dat hoeft er niet als vergelijkbaar bij. */
  initiatiefId?: string;
  kolomNaam: (lead: Lead) => string;
  onOpenLead: (id: string) => void;
  onKiesInitiatief: (id: string) => void;
}

/** Wat er al is dat op de nieuwe lead lijkt, terwijl je hem invult. */
export function VergelijkbaarBanner({
  title,
  organization,
  initiatiefId,
  kolomNaam,
  onOpenLead,
  onKiesInitiatief,
}: Props) {
  const { data } = useCheckDuplicates(title, organization, initiatiefId);
  if (!data || data.leads.length + data.initiatieven.length === 0) return null;
  return (
    <nldd-banner variant="warning" size="sm" text="Dit lijkt op iets wat er al is">
      <nldd-container gap="4">
        {data.initiatieven.map((i) => (
          <Regel
            key={i.id}
            naam={i.naam}
            uitleg="initiatief, kies om de lead daar te zetten"
            onClick={() => onKiesInitiatief(i.id)}
          />
        ))}
        {data.leads.map((lead) => (
          <Regel
            key={lead.id}
            naam={lead.title}
            uitleg={[
              'lead',
              lead.organization,
              lead.initiatief && lead.initiatief_id !== initiatiefId ? lead.initiatief.naam : null,
              kolomNaam(lead),
            ]
              .filter(Boolean)
              .join(', ')}
            onClick={() => onOpenLead(lead.id)}
          />
        ))}
      </nldd-container>
    </nldd-banner>
  );
}

function Regel({ naam, uitleg, onClick }: { naam: string; uitleg: string; onClick: () => void }) {
  return (
    <nldd-container layout="wrap" gap="4" vertical-alignment="center">
      <NlddButton variant="neutral-transparent" size="xs" text={naam} onClick={onClick} />
      <nldd-text size="sm" color="secondary"><p>{uitleg}</p></nldd-text>
    </nldd-container>
  );
}
