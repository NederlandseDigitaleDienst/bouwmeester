import { Input } from '@/components/common/Input';
import { Vinkje } from '@/components/common/Vinkje';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { CASUSTYPE_ID } from '@/components/casussen/startvragen';
import { useUpdateInitiatiefSettings } from '@/hooks/useInitiatieven';
import { ANTWOORDTYPE_LABELS, type Antwoordtype, type InitiatiefDetail, type Startvraag } from '@/types';
import { EisenLijst } from './EisenLijst';
import { OrderActions } from './OrderActions';
import { nieuwId, useLijstBewerken } from './useLijstBewerken';
import { useFormCheck } from '@/hooks/useFormCheck';

const ANTWOORDTYPE_OPTIONS = Object.entries(ANTWOORDTYPE_LABELS).map(([value, label]) => ({ value, label }));
const MAX_VRAGEN = 30;

function isKeuze(t: Antwoordtype) {
  return t === 'een_keuze' || t === 'meer_keuzes';
}

/** Wat er nog niet klopt aan een vraag; leeg als hij goed is. Zelfde regels als de backend. */
function probleem(v: Startvraag): string {
  if (!v.vraag.trim()) return 'De vraag moet ingevuld zijn.';
  if (isKeuze(v.antwoordtype) && v.opties.filter((o) => o.trim()).length < 2) return 'Er moeten minstens twee keuzes zijn.';
  return '';
}

/**
 * De startvragen van een initiatief beheren: vragen toevoegen, aanpassen,
 * verplaatsen en weghalen. Per vraag het antwoordtype (ja/nee, één keuze,
 * meer keuzes, vrij antwoord), de keuzes, of hij verplicht is en of het
 * antwoord op het casuskaartje komt. De vraag naar intern of satelliet is
 * vast: hij bepaalt of de acceptatiecriteria volgen, dus alleen zijn plek en
 * "op het kaartje" zijn te veranderen. Bewaar stuurt de hele lijst; de
 * standaardlijst terugzetten stuurt een lege.
 */
export function StartvragenEditor({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settingsMutation = useUpdateInitiatiefSettings();
  const geldend = initiatief.startvragen ?? [];
  const geldendKey = JSON.stringify(geldend);
  const { lijst: vragen, zet: zetDeel, verplaats, haalWeg, voegToe, herstel } = useLijstBewerken<Startvraag>(geldend);

  const dirty = JSON.stringify(vragen) !== geldendKey;
  const { errors, check } = useFormCheck({ vragen: vragen.map(probleem).find(Boolean) });

  const zet = (i: number, deel: Partial<Startvraag>) => {
    const antwoordtype = deel.antwoordtype ?? vragen[i].antwoordtype;
    zetDeel(i, {
      ...deel,
      // Geen keuzes bij ja/nee of een vrij antwoord; een vrij antwoord past niet op het kaartje.
      ...(isKeuze(antwoordtype) ? {} : { opties: [] }),
      ...(antwoordtype === 'vrij' ? { op_kaartje: false } : {}),
    });
  };
  const nieuweVraag = () =>
    voegToe(() => ({ id: nieuwId('vraag'), vraag: '', antwoordtype: 'ja_nee', opties: [], verplicht: true, op_kaartje: false }));
  const opslaan = (lijst: Startvraag[]) =>
    settingsMutation.mutate({
      id: initiatief.id,
      data: { startvragen: lijst.map((v) => ({ ...v, vraag: v.vraag.trim(), opties: v.opties.map((o) => o.trim()).filter(Boolean) })) },
    });

  return (
    <nldd-container gap="12">
      {vragen.map((v, i) => {
        const vast = v.id === CASUSTYPE_ID;
        const fout = errors.vragen ? probleem(v) : '';
        return (
          <nldd-box key={v.id} background="base">
            <nldd-container gap="8" padding="12">
              <nldd-container layout="row" gap="4" vertical-alignment="center">
                <nldd-container width="20px">
                  <nldd-text size="sm" color="secondary"><p>{i + 1}.</p></nldd-text>
                </nldd-container>
                <nldd-container grow width="0">
                  <Input
                    type="text"
                    value={v.vraag}
                    aria-label={`Vraag ${i + 1}`}
                    placeholder="Welke vraag stel je bij de start?"
                    maxLength={300}
                    disabled={vast}
                    onChange={(e) => zet(i, { vraag: e.target.value })}
                    error={fout && !v.vraag.trim() ? fout : undefined}
                  />
                </nldd-container>
                <OrderActions
                  name={`Vraag ${i + 1}`}
                  first={i === 0}
                  last={i === vragen.length - 1}
                  onUp={() => verplaats(i, -1)}
                  onDown={() => verplaats(i, 1)}
                  onRemove={vast ? undefined : () => haalWeg(i)}
                />
              </nldd-container>
              <nldd-container layout="wrap" gap="16" vertical-alignment="center" padding-left="24">
                <Select
                  size="sm"
                  width="200px"
                  aria-label={`Antwoordtype van vraag ${i + 1}`}
                  options={ANTWOORDTYPE_OPTIONS}
                  value={v.antwoordtype}
                  disabled={vast}
                  onChange={(e) => zet(i, { antwoordtype: e.target.value as Antwoordtype })}
                />
                <Vinkje label="Verplicht" checked={v.verplicht} disabled={vast} onChange={(verplicht) => zet(i, { verplicht })} />
                <Vinkje
                  label="Op het kaartje"
                  checked={v.op_kaartje}
                  disabled={v.antwoordtype === 'vrij'}
                  onChange={(op_kaartje) => zet(i, { op_kaartje })}
                />
              </nldd-container>
              {vast ? (
                <nldd-container padding-left="24">
                  <nldd-text size="xs" color="secondary">
                    <p>Vaste vraag: hij bepaalt of de acceptatiecriteria volgen. Tekst en keuzes ({v.opties.join(' / ')}) liggen vast.</p>
                  </nldd-text>
                </nldd-container>
              ) : (
                isKeuze(v.antwoordtype) && (
                  <nldd-container padding-left="24">
                    <EisenLijst
                      items={v.opties}
                      onChange={(opties) => zet(i, { opties })}
                      naam="Keuze"
                      placeholder="Nieuwe keuze"
                      leeg="Nog geen keuzes. Voeg er minstens twee toe."
                      nieuwLabel={`Nieuwe keuze bij vraag ${i + 1}`}
                      max={20}
                    />
                  </nldd-container>
                )
              )}
              {fout && v.vraag.trim() && (
                <nldd-container padding-left="24">
                  <nldd-text size="sm" color="critical" role="alert">
                    <p>{fout}</p>
                  </nldd-text>
                </nldd-container>
              )}
            </nldd-container>
          </nldd-box>
        );
      })}
      <nldd-container horizontal-alignment="left">
        <NlddButton variant="secondary" size="sm" startIcon="plus" onClick={nieuweVraag} disabled={vragen.length >= MAX_VRAGEN} text="Vraag toevoegen" />
      </nldd-container>
      <nldd-container layout="row" gap="8" horizontal-alignment="right">
        <NlddButton variant="neutral-transparent" size="sm" onClick={() => opslaan([])} disabled={settingsMutation.isPending} text="Standaardlijst terugzetten" />
        <NlddButton variant="secondary" size="sm" disabled={!dirty} onClick={herstel} text="Herstel" />
        <NlddButton size="sm" onClick={() => check() && opslaan(vragen)} loading={settingsMutation.isPending} disabled={!dirty} text="Bewaar" />
      </nldd-container>
    </nldd-container>
  );
}
