import { NlddButton } from '@/components/nldd/NlddButton';
import { useResolveFccConflict } from '@/hooks/useFcc';
import type { Opdracht } from '@/types';
import { formatCurrency } from '@/utils/format';

const bedrag = (waarde: number | string | null | undefined) =>
  waarde == null || waarde === '' ? 'leeg' : formatCurrency(waarde);

/** An amount changed here and in FCC: show both, and let someone choose. */
export function FccConflict({ opdracht, canResolve }: { opdracht: Opdracht; canResolve: boolean }) {
  const resolve = useResolveFccConflict();
  const fcc = (opdracht.fcc_raw_data ?? {}) as Record<string, number | string | null | undefined>;
  const rijen = [
    { label: 'Budget', ons: opdracht.budget, fcc: fcc.Budget_huidig_jaar_ },
    { label: 'Gerealiseerd', ons: opdracht.gerealiseerd, fcc: fcc.Gerealiseerde_kosten_huidig_jaar_ },
  ];
  const kies = (resolution: 'use_ours' | 'use_theirs') => resolve.mutate({ id: opdracht.id, resolution });

  return (
    <nldd-container gap="12">
      <nldd-banner
        variant="warning"
        size="sm"
        text="Deze opdracht is hier en in FCC gewijzigd"
        supporting-text="De import laat de opdracht met rust tot iemand kiest welke versie geldt."
      />
      <nldd-list appearance="box-tinted" dividers="always" accessible-label="Bedragen hier en in FCC">
        {rijen.map((r) => (
          <nldd-list-item key={r.label}>
            <nldd-text-cell text={r.label} supporting-text={`${bedrag(r.ons)} hier, ${bedrag(r.fcc)} in FCC`} />
          </nldd-list-item>
        ))}
      </nldd-list>
      {canResolve && (
        <nldd-container layout="wrap" gap="8">
          <NlddButton variant="secondary" size="sm" text="Onze versie houden" disabled={resolve.isPending} onClick={() => kies('use_ours')} />
          <NlddButton variant="secondary" size="sm" text="Versie van FCC overnemen" disabled={resolve.isPending} onClick={() => kies('use_theirs')} />
        </nldd-container>
      )}
    </nldd-container>
  );
}
