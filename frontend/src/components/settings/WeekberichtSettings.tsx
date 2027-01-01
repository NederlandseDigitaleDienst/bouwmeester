import { InstellingenBlok } from '@/components/common/InstellingenBlok';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import { LoadError } from '@/components/common/LoadError';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useToast } from '@/contexts/ToastContext';
import {
  useStuurWeekberichtVoorbeeld,
  useUpdateWeekbericht,
  useWeekbericht,
  type WeekberichtKeuze,
} from '@/hooks/useWeekbericht';
import { Schakelaar } from './Schakelaar';

const ONDERDELEN: { key: keyof WeekberichtKeuze; label: string }[] = [
  { key: 'stilstand', label: 'Mijn leads die twee weken stilliggen' },
  { key: 'acties', label: 'Mijn leads met een actie waarvan de datum voorbij is' },
  { key: 'zonder_eigenaar', label: 'Leads zonder verantwoordelijke in mijn initiatieven' },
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

  const aan = ONDERDELEN.filter(({ key }) => data[key]).length;

  return (
    <nldd-container ref={ref} id="weekbericht">
    <InstellingenBlok icon="calendar" titel="Weekbericht over leads" samenvatting={aan ? `${aan} van ${ONDERDELEN.length} onderdelen aan` : 'uit'} defaultOpen={hash === '#weekbericht'} uitleg={<>Op maandagochtend hooguit één bericht in Mattermost, alleen als er iets op jou wacht. {data.actief ? '' : ' Het staat nog voor iedereen uit.'}</>}>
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
    </InstellingenBlok>
    </nldd-container>
  );
}
