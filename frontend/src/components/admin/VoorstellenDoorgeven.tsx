import { useState } from 'react';
import { geefVoorstellenDoor, type OrganisatieVoorstel } from '@/api/organisatieVoorstellen';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { opsomming } from '@/utils/tekst';

const KEY = ['organisatie-voorstellen'];

const aantal = (n: number) => (n === 1 ? '1 voorstel' : `${n} voorstellen`);

/** Only who can decide on every one of these. */
function kanAllemaal(voorstellen: OrganisatieVoorstel[]) {
  const [eerste, ...rest] = voorstellen;
  return (eerste?.kan_naar ?? []).filter(({ id }) => rest.every((v) => v.kan_naar.some((p) => p.id === id)));
}

/** Choose who decides on these proposals instead of you. */
export function DoorgeefVenster({ voorstellen, onClose, onKlaar }: {
  voorstellen: OrganisatieVoorstel[];
  onClose: () => void;
  onKlaar: (mislukt: number) => void;
}) {
  const mensen = kanAllemaal(voorstellen);
  const [gekozen, setGekozen] = useState(mensen.length === 1 ? mensen[0].id : '');
  const ontvanger = mensen.find(({ id }) => id === gekozen);
  const { errors, check } = useFormCheck({ persoon: !gekozen && 'Er moet iemand gekozen zijn.' });
  const geef = useMutationWithError({
    mutationFn: () => geefVoorstellenDoor(voorstellen.map((v) => v.id), gekozen),
    errorMessage: 'Doorgeven is niet gelukt',
    invalidateKeys: [KEY],
    onSuccess: (uitkomst) => onKlaar(uitkomst.filter((u) => !u.gelukt).length),
  });

  return (
    <Modal
      form
      open
      dismissText="Annuleer"
      onClose={onClose}
      title={`${aantal(voorstellen.length)} doorgeven`}
      size="sm"
      footer={
        mensen.length > 0 ? (
          <FormModalFooter submitLabel="Geef door" isLoading={geef.isPending} onSubmit={() => check() && geef.mutate()} />
        ) : undefined
      }
    >
      {mensen.length === 0 ? (
        <nldd-text>
          <p>
            Niemand anders kan over deze keuze beslissen. Doorgeven kan alleen bij een plaatsing, aan iemand die de
            eenheid leidt en al eens heeft ingelogd. Gaat je keuze over meer eenheden, geef ze dan per eenheid door.
          </p>
        </nldd-text>
      ) : (
        <nldd-container gap="16">
          <Select
            label="Aan wie"
            required
            value={gekozen}
            onChange={(e) => setGekozen(e.target.value)}
            placeholder="Kies een leidinggevende"
            options={mensen.map(({ id, naam }) => ({ value: id, label: naam }))}
            error={errors.persoon}
          />
          <nldd-text size="sm" color="secondary">
            <p>
              {ontvanger?.naam ?? 'Deze persoon'} krijgt een melding, ziet alleen wat is doorgegeven en keurt dat goed of
              wijst het af. Je kunt het terughalen zolang er niet over besloten is.
            </p>
            {ontvanger && (
              <p>
                {ontvanger.mattermost
                  ? 'De melding komt ook als privébericht in Mattermost.'
                  : `${ontvanger.naam} heeft Mattermost niet gekoppeld en ziet de melding dus alleen in Bouwmeester.`}
              </p>
            )}
          </nldd-text>
        </nldd-container>
      )}
    </Modal>
  );
}

/** What someone else decides on now, one row for each person. */
export function DoorgegevenVoorstellen({ voorstellen }: { voorstellen: OrganisatieVoorstel[] }) {
  const haalTerug = useMutationWithError({
    mutationFn: (ids: string[]) => geefVoorstellenDoor(ids, null),
    errorMessage: 'Terughalen is niet gelukt',
    invalidateKeys: [KEY],
  });
  const per = new Map<string, OrganisatieVoorstel[]>();
  for (const v of voorstellen) {
    if (v.ligt_bij) per.set(v.ligt_bij.id, [...(per.get(v.ligt_bij.id) ?? []), v]);
  }
  if (per.size === 0) return null;
  return (
    <nldd-container gap="8">
      <nldd-title size="display-6"><h3>Doorgegeven</h3></nldd-title>
      <Lijst rijen={[...per.entries()]} label="Doorgegeven voorstellen" wat="mensen">
        {([id, rijen]) => (
          <LijstRij
            key={id}
            titel={`${aantal(rijen.length)} bij ${rijen[0].ligt_bij?.naam}`}
            feiten={[`Over ${opsomming(rijen.map((v) => v.person_naam))}`]}
            knop={{
              tekst: 'Haal terug',
              icon: 'undo',
              onClick: () => haalTerug.mutate(rijen.map((v) => v.id)),
              disabled: haalTerug.isPending,
            }}
          />
        )}
      </Lijst>
    </nldd-container>
  );
}
