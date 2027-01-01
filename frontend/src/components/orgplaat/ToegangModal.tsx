import { useMemo, useState } from 'react';
import { errorDetail } from '@/api/client';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useOrgplaatToegang, useSetOrgplaatToegang } from '@/hooks/useOrgplaten';

/** Who may look at the plates: everyone in the chosen eenheden, now and later. */
export function ToegangModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title="Wie de orgplaten ziet">
      <Toegang />
    </Modal>
  );
}

function Toegang() {
  const { data: toegang, isLoadingError, refetch } = useOrgplaatToegang();
  const { data: eenheden = [] } = useOrganisatieFlat();
  const zet = useSetOrgplaatToegang();
  const [fout, setFout] = useState('');

  const opties = useMemo(() => {
    const perId = new Map(eenheden.map((e) => [e.id, e.naam]));
    const al = new Set(toegang?.map((t) => t.id));
    return eenheden
      .filter((e) => !al.has(e.id))
      .map((e) => {
        const boven = e.parent_id ? perId.get(e.parent_id) : undefined;
        return { value: e.id, label: boven ? `${e.naam} (${boven})` : e.naam };
      });
  }, [eenheden, toegang]);

  if (isLoadingError) return <LoadError what="De toegang tot de orgplaten" onRetry={refetch} />;
  if (!toegang) return <LoadingSpinner />;

  const bewaar = (ids: string[]) => {
    setFout('');
    zet.mutate(ids, { onError: (e) => setFout(errorDetail(e) || 'Bewaren is niet gelukt.') });
  };

  return (
    <nldd-container gap="12">
      <nldd-text size="sm" color="secondary">
        <p>
          Iedereen die in deze eenheden geplaatst is, ook in de teams eronder, kan alle orgplaten bekijken. Wie erbij komt ziet ze
          meteen, wie vertrekt niet meer. Bewerken kan alleen met de rol voor orgplaten.
        </p>
      </nldd-text>
      <nldd-list type="form" appearance="box-tinted" accessible-label="Eenheden die de orgplaten zien">
        {toegang.map((t) => (
          <nldd-list-item key={t.id}>
            <nldd-text-cell text={t.naam} supporting-text={t.personen === 1 ? '1 persoon' : `${t.personen} personen`} />
            <nldd-cell width="fit-content">
              <NlddIconButton
                icon="close"
                accessibleLabel={`${t.naam} ziet de orgplaten niet meer`}
                variant="neutral-transparent"
                onClick={() => bewaar(toegang.filter((a) => a.id !== t.id).map((a) => a.id))}
              />
            </nldd-cell>
          </nldd-list-item>
        ))}
        <nldd-inline-dialog slot="empty" text="Nog geen eenheden" />
      </nldd-list>
      <nldd-container max-width="320px">
        <CreatableSelect
          key={toegang.length}
          label="Eenheid toevoegen"
          value=""
          options={opties}
          placeholder="Zoek een eenheid"
          hideOptional
          onChange={(id) => id && bewaar([...toegang.map((t) => t.id), id])}
        />
      </nldd-container>
      {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
    </nldd-container>
  );
}
