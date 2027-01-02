import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import { apiGet, apiPost } from '@/api/client';
import { Input } from '@/components/common/Input';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Vinkje } from '@/components/common/Vinkje';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';
import { opsomming } from '@/utils/tekst';
import { FunctieVeld } from './FunctieVeld';

interface KloptDit {
  functie: string | null;
  teams: { naam: string; leidinggevenden: string[] }[];
}

const PATH = '/api/auth/onboarding/klopt-dit';

/** One look at your functie and leidinggevende. Right already: one tap. */
export function KloptDitStep({ onComplete }: { onComplete: () => void }) {
  const { data, isError, refetch } = useQuery({ queryKey: ['klopt-dit'], queryFn: () => apiGet<KloptDit>(PATH), gcTime: 0 });
  if (isError) return <LoadError what="Je gegevens" onRetry={() => void refetch()} />;
  if (!data) return <LoadingSpinner />;
  return <KloptDitForm data={data} onComplete={onComplete} />;
}

function KloptDitForm({ data, onComplete }: { data: KloptDit; onComplete: () => void }) {
  const [functie, setFunctie] = useState(data.functie ?? '');
  const [kloptNiet, setKloptNiet] = useState(false);
  const [wieWel, setWieWel] = useState('');
  const { errors, check } = useFormCheck({ functie: !functie.trim() && 'Er moet een functie gekozen zijn.' });
  const save = useMutation({
    mutationFn: () =>
      apiPost(PATH, { functie: functie.trim(), leidinggevende_klopt_niet: kloptNiet, wie_wel: kloptNiet ? wieWel.trim() || null : null }),
    onSuccess: onComplete,
  });

  return (
    <nldd-container gap="16">
      <nldd-text size="sm" color="secondary">
        <p>Zo sta je nu in Bouwmeester. Klopt het, dan ben je met één tik klaar.</p>
      </nldd-text>
      <FunctieVeld value={functie} onChange={setFunctie} error={errors.functie} />
      <nldd-list appearance="box-tinted" dividers="always" accessible-label="Je leidinggevende">
        {data.teams.map((team) => (
          <nldd-list-item key={team.naam}>
            <nldd-text-cell
              text={team.leidinggevenden.length ? opsomming(team.leidinggevenden) : 'Nog niemand bekend'}
              supporting-text={`Leidinggevende bij ${team.naam}`}
            />
          </nldd-list-item>
        ))}
      </nldd-list>
      <Vinkje label="Mijn leidinggevende klopt niet" checked={kloptNiet} onChange={setKloptNiet} />
      {kloptNiet && (
        <Input
          label="Wie is het wel?"
          value={wieWel}
          onChange={(e) => setWieWel(e.target.value)}
          helperText="Een beheerder past het aan."
        />
      )}
      {save.isError && <nldd-banner variant="critical" size="sm" text="Opslaan is niet gelukt. Probeer het opnieuw." />}
      <nldd-container horizontal-alignment="right">
        <NlddButton text={kloptNiet ? 'Geef door' : 'Dit klopt'} loading={save.isPending} onClick={() => check() && save.mutate()} />
      </nldd-container>
    </nldd-container>
  );
}
