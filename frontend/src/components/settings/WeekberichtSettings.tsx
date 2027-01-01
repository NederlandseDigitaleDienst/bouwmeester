import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import { LoadError } from '@/components/common/LoadError';
import { NlddButton } from '@/components/nldd/NlddButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useToast } from '@/contexts/ToastContext';
import {
  useStuurWeekberichtVoorbeeld,
  useUpdateWeekbericht,
  useWeekbericht,
  type WeekberichtKeuze,
} from '@/hooks/useWeekbericht';

const ONDERDELEN: { key: keyof WeekberichtKeuze; label: string }[] = [
  { key: 'stilstand', label: 'Mijn leads die twee weken stilliggen' },
  { key: 'acties', label: 'Mijn leads met een actie waarvan de datum voorbij is' },
  { key: 'zonder_eigenaar', label: 'Leads zonder eigenaar in mijn initiatieven' },
];

/** Wat er in het weekbericht over leads mag staan; per onderdeel uit te zetten. */
export function WeekberichtSettings() {
  const { data, isError, refetch } = useWeekbericht();
  const update = useUpdateWeekbericht();
  const voorbeeld = useStuurWeekberichtVoorbeeld();
  const { showSuccess } = useToast();
  const { hash } = useLocation();
  const ref = useRef<HTMLElement>(null);
  const klaar = !!data;
  // De link onder het bericht komt hier uit.
  useEffect(() => {
    if (!klaar || hash !== '#weekbericht') return;
    // Even wachten: de blokken erboven halen hun gegevens nog op en duwen dit omlaag.
    const timer = setTimeout(() => ref.current?.scrollIntoView({ block: 'start' }), 400);
    return () => clearTimeout(timer);
  }, [klaar, hash]);

  if (isError && !data) return <LoadError what="Je keuze voor het weekbericht" onRetry={() => void refetch()} />;
  if (!data) return null;

  return (
    <nldd-card ref={ref} id="weekbericht">
      <nldd-container padding="24" sm-padding="16" gap="16">
        <nldd-container gap="2">
          <nldd-title size="display-5"><h2>Weekbericht over leads</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>
              Op maandagochtend hooguit één bericht in Mattermost, alleen als er iets op jou wacht.
              {data.actief ? '' : ' Het staat nog voor iedereen uit.'}
            </p>
          </nldd-text>
        </nldd-container>
        <nldd-container gap="8">
          {ONDERDELEN.map(({ key, label }) => (
            <Schakelaar
              key={key}
              label={label}
              aan={data[key]}
              onWissel={() => {
                const { stilstand, acties, zonder_eigenaar } = data;
                update.mutate({ stilstand, acties, zonder_eigenaar, [key]: !data[key] });
              }}
            />
          ))}
        </nldd-container>
        <nldd-container layout="row">
          <NlddButton
            variant="secondary"
            size="sm"
            text="Stuur mij een voorbeeld"
            loading={voorbeeld.isPending}
            onClick={() =>
              voorbeeld.mutate(undefined, { onSuccess: () => showSuccess('Het voorbeeld staat in Mattermost.') })
            }
          />
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}

function Schakelaar({ label, aan, onWissel }: { label: string; aan: boolean; onWissel: () => void }) {
  const ref = useRef<HTMLElement & { checked?: boolean }>(null);
  // De schakelaar zet zichzelf om; terug naar wat bewaard is, tot dat verandert.
  useNlddEvent(ref, 'change', () => {
    if (ref.current) ref.current.checked = aan;
    onWissel();
  });
  return <nldd-switch-field ref={ref} checked={orUndef(aan)} label={label} />;
}
