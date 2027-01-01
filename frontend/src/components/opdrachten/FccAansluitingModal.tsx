import { useState } from 'react';
import { ApiError, errorDetail } from '@/api/client';
import { EmptyState } from '@/components/common/EmptyState';
import { Modal } from '@/components/common/Modal';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useConfirmFccJaar, useFccAansluiting } from '@/hooks/useFcc';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import { FCC_VERSCHIL_LABELS, type FccAansluiting, type FccVerschil } from '@/types';
import { formatCurrency } from '@/utils/format';

const VELDEN = [
  { veld: 'budget', label: 'Budget' },
  { veld: 'gerealiseerd', label: 'Gerealiseerd' },
] as const;

function hierEnFcc(ons: string, fcc: string): string {
  return `${formatCurrency(ons)} hier, ${formatCurrency(fcc)} in FCC`;
}

/** "Budget € 100 hier, € 250 in FCC", for the amounts that differ. */
function verschilTekst({ ons, fcc, reden }: FccVerschil): string {
  // Without an amount from FCC there is nothing to compare with.
  if (reden === 'onleesbaar') return VELDEN.map(({ veld, label }) => `${label} ${formatCurrency(ons[veld])} hier`).join('. ');
  return VELDEN.filter(({ veld }) => Number(ons[veld]) !== Number(fcc[veld]))
    .map(({ veld, label }) => `${label} ${hierEnFcc(ons[veld], fcc[veld])}`)
    .join('. ');
}

/** Ask which year FCC is in; until someone answers, no amounts come in. */
function JaarBevestigen({ stand, onDone }: { stand: FccAansluiting; onDone: () => void }) {
  const bevestig = useConfirmFccJaar(onDone);
  const [vraag, setVraag] = useState<number | null>(null);
  const nieuwJaar = stand.fcc_jaar + 1;
  return (
    <nldd-container gap="12">
      <nldd-text size="sm">
        <p>
          {`FCC vermeldt niet bij welk jaar een bedrag hoort. Daarom neemt Bouwmeester sinds 1 januari ${stand.huidig_jaar} geen bedragen over. Kijk in FCC of het huidige jaar al op ${nieuwJaar} staat.`}
        </p>
      </nldd-text>
      <nldd-banner
        variant={stand.lijkt_omgezet ? 'neutral' : 'warning'}
        size="sm"
        text={
          stand.lijkt_omgezet
            ? `De gerealiseerde kosten in FCC zijn lager dan die van ${stand.fcc_jaar}. Dat wijst erop dat FCC op ${nieuwJaar} staat.`
            : `De gerealiseerde kosten in FCC zijn niet lager dan die van ${stand.fcc_jaar}. FCC staat waarschijnlijk nog op ${stand.fcc_jaar}.`
        }
      />
      <nldd-container layout="wrap" gap="8">
        <NlddButton
          variant={stand.lijkt_omgezet ? 'primary' : 'secondary'}
          text={`FCC staat op ${nieuwJaar}`}
          disabled={bevestig.isPending}
          onClick={() => setVraag(nieuwJaar)}
        />
        <NlddButton
          variant={stand.lijkt_omgezet ? 'secondary' : 'primary'}
          text={`FCC staat nog op ${stand.fcc_jaar}`}
          disabled={bevestig.isPending}
          onClick={() => setVraag(stand.fcc_jaar)}
        />
      </nldd-container>
      <ConfirmDialog
        open={vraag !== null}
        onClose={() => setVraag(null)}
        onConfirm={() => {
          if (vraag !== null) bevestig.mutate(vraag);
          setVraag(null);
        }}
        title={`Bedragen overnemen voor ${vraag ?? ''}`}
        confirmLabel="Overnemen"
        variant="default"
      >
        <p>
          {vraag === nieuwJaar
            ? `Elk lopend project krijgt een opdracht voor ${nieuwJaar} met de bedragen die nu in FCC staan. De bedragen van ${stand.fcc_jaar} blijven staan.`
            : `De bedragen die nu in FCC staan gaan naar de opdrachten van ${stand.fcc_jaar}. Daarna wacht Bouwmeester weer op bevestiging.`}
        </p>
      </ConfirmDialog>
    </nldd-container>
  );
}

/** FCC as it is now next to our opdrachten: the totals, and every difference. */
export function FccAansluitingModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, error, isFetching, isError, refetch } = useFccAansluiting(open);
  const { openOpdrachtDetail } = useOpdrachtDetail();

  return (
    <Modal open={open} onClose={onClose} title="Aansluiting met FCC" size="lg">
      {isFetching && !data ? (
        <LoadingSpinner text="FCC wordt uitgelezen..." />
      ) : error instanceof ApiError && error.status === 502 ? (
        <EmptyState
          icon="exclamation-triangle"
          title="FCC geeft geen bruikbaar antwoord"
          description={`${errorDetail(error)} Het begrotingsjaar bevestigen kan zodra Bouwmeester FCC weer kan lezen.`.trim()}
          action={<NlddButton text="Opnieuw proberen" onClick={() => void refetch()} />}
        />
      ) : isError || !data ? (
        <LoadError what="De bedragen uit FCC" onRetry={refetch} />
      ) : (
        <nldd-container gap="24">
          {data.wacht && <JaarBevestigen stand={data} onDone={refetch} />}

          <nldd-container gap="8">
            <nldd-title size="display-6"><h2>{`Totaal begrotingsjaar ${data.fcc_jaar}`}</h2></nldd-title>
            <nldd-list appearance="box-base" dividers="always" accessible-label="Totalen hier en in FCC">
              {VELDEN.map(({ veld, label }) => (
                <nldd-list-item key={veld}>
                  <nldd-text-cell text={label} supporting-text={hierEnFcc(data.ons[veld], data.fcc[veld])} />
                </nldd-list-item>
              ))}
            </nldd-list>
            <nldd-text size="xs" color="secondary">
              <p>Alle FCC-opdrachten, ook geannuleerde. In de totalen op de pagina telt het budget van een geannuleerde opdracht niet mee.</p>
            </nldd-text>
          </nldd-container>

          <nldd-container gap="8">
            <nldd-title size="display-6"><h2>{`Verschillen (${data.verschillen.length})`}</h2></nldd-title>
            <nldd-list appearance="box-base" dividers="always" accessible-label="Verschillen met FCC">
              {data.verschillen.map((v) => {
                const cel = (
                  <nldd-text-cell
                    overline={FCC_VERSCHIL_LABELS[v.reden]}
                    text={v.titel}
                    supporting-text={verschilTekst(v)}
                  />
                );
                const { opdracht_id } = v;
                return opdracht_id ? (
                  <NlddListItemButton key={v.fcc_id} onClick={() => openOpdrachtDetail(opdracht_id)}>
                    {cel}
                    <nldd-spacer-cell size="8" />
                    <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
                  </NlddListItemButton>
                ) : (
                  <nldd-list-item key={v.fcc_id}>{cel}</nldd-list-item>
                );
              })}
              <nldd-inline-dialog slot="empty" text="Alle bedragen zijn gelijk aan FCC" />
            </nldd-list>
          </nldd-container>
        </nldd-container>
      )}
    </Modal>
  );
}
