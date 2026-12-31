import { useEffect, useRef } from 'react';
import { MattermostLinkSection } from '@/components/settings/MattermostLinkSection';
import { useMattermostLinkStatus } from '@/hooks/useMattermost';
import { useSyncMij } from '@/hooks/useSmoelenboek';
import { useAuth } from '@/contexts/AuthContext';
import { NlddButton } from '@/components/nldd/NlddButton';

export function MattermostStep({ onComplete }: { onComplete: () => void }) {
  const { person: authPerson } = useAuth();
  const personId = authPerson?.id ?? undefined;
  const hasPersonId = !!personId;

  const { data: linkStatus } = useMattermostLinkStatus(true, hasPersonId, personId);
  const linked = linkStatus?.linked ?? false;
  const sync = useSyncMij();
  const gestart = useRef(false);

  // Once linked, put the person in the teams and channels of their units.
  // The backend also does this when the link is made; running it here shows
  // the result, and adding someone twice is a no-op.
  useEffect(() => {
    if (linked && !gestart.current) {
      gestart.current = true;
      sync.mutate();
    }
  }, [linked, sync]);

  if (linked) {
    const r = sync.data;
    return (
      <nldd-container gap="12" padding-block="32">
        <nldd-inline-dialog variant="success" text="Mattermost gekoppeld" supporting-text="Je ontvangt nu notificaties in Mattermost." />
        {sync.isPending && <nldd-activity-indicator size="20" show-text text="Teams en kanalen bijwerken..." />}
        {r && r.toegevoegd.length > 0 && (
          <nldd-container gap="4">
            <nldd-text size="sm" weight="medium"><p>Toegevoegd aan</p></nldd-text>
            {r.toegevoegd.map((t) => (
              <nldd-text key={t} size="sm"><p>{t}</p></nldd-text>
            ))}
          </nldd-container>
        )}
        {r && r.mislukt.length > 0 && (
          <nldd-banner
            variant="warning"
            size="sm"
            text={`Niet gelukt: ${r.mislukt.join(', ')}. Vraag je teamleider om je toe te voegen.`}
          />
        )}
        {r?.reden && r.toegevoegd.length === 0 && <nldd-text size="sm" color="secondary"><p>{r.reden}</p></nldd-text>}
        <nldd-container layout="row">
          <NlddButton text="Doorgaan" variant="primary" onClick={onComplete} />
        </nldd-container>
      </nldd-container>
    );
  }

  return (
    <nldd-container gap="16">
      <nldd-container gap="4">
        <nldd-text weight="medium"><p>Koppel Mattermost</p></nldd-text>
        <nldd-text size="sm" color="secondary">
          <p>
            Na het koppelen zetten we je in de Mattermost-teams en -kanalen van je team. Je krijgt er ook
            meldingen over taken en dossiers.
          </p>
        </nldd-text>
      </nldd-container>
      <MattermostLinkSection compact />
    </nldd-container>
  );
}
