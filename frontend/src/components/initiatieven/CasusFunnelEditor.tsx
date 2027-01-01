import { useEffect, useRef, useState } from 'react';

import { errorDetail } from '@/api/client';
import { Input } from '@/components/common/Input';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { TAG_KLEUR_OPTIES, leadColumnTagColor } from '@/components/leads/stageColors';
import { useUpdateInitiatiefSettings } from '@/hooks/useInitiatieven';
import type { CasusFaseDef, InitiatiefDetail } from '@/types';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { OrderActions } from './OrderActions';
import { useFormCheck } from '@/hooks/useFormCheck';

const KLEUREN = TAG_KLEUR_OPTIES.map((k) => ({ value: k.value, label: k.label }));
const MAX_FASES = 12;

/** Een id voor een nieuwe fase, uit de naam: kleine letters, cijfers en _. */
function nieuweId(naam: string, bestaand: string[]): string {
  const basis =
    naam
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 34) || 'fase';
  let id = basis;
  for (let n = 2; bestaand.includes(id); n++) id = `${basis}_${n}`;
  return id;
}

const gelijk = (a: CasusFaseDef[], b: CasusFaseDef[]) => {
  const schoon = (l: CasusFaseDef[]) =>
    l.map((f) => ({
      id: f.id,
      naam: f.naam.trim(),
      kleur: f.kleur,
      omschrijving: f.omschrijving?.trim() || null,
      door_als: f.door_als?.trim() || null,
    }));
  return JSON.stringify(schoon(a)) === JSON.stringify(schoon(b));
};

/**
 * De casusfunnel bewerken: de fases waar een casus doorheen gaat, met per
 * fase een naam, kleur, omschrijving en wanneer een casus door mag ("door
 * als"; bij de laatste fase "klaar als"). Het funnelbord op de RegelReis
 * neemt de fases over, en de casusgegevens tonen de omschrijving.
 *
 * Bewaar in één keer; zolang je niets eigens opslaat geldt het voorstel. Een
 * fase weghalen waar nog casussen in staan weigert de backend; die melding
 * staat dan onder de knoppen. Eigenaar-only, net als de andere instellingen.
 */
export function CasusFunnelEditor({ initiatief }: { initiatief: InitiatiefDetail }) {
  const settings = useUpdateInitiatiefSettings();
  const geldend = initiatief.casus_fases ?? [];
  const voorstel = initiatief.casus_fases_voorstel ?? [];
  const isVoorstel = initiatief.casus_fases_is_voorstel ?? true;

  const [fases, setFases] = useState<CasusFaseDef[]>(geldend);
  const [fout, setFout] = useState('');
  // Na opslaan of een herlaadactie de funnel van de server volgen.
  const geldendKey = JSON.stringify(geldend);
  useEffect(() => {
    setFases(JSON.parse(geldendKey) as CasusFaseDef[]);
  }, [geldendKey]);

  const dirty = !gelijk(fases, geldend);
  const { errors, check } = useFormCheck({ naam: fases.some((x) => !x.naam.trim()) && 'Een naam moet ingevuld zijn.' });

  const zet = (i: number, deel: Partial<CasusFaseDef>) =>
    setFases((prev) => prev.map((f, j) => (j === i ? { ...f, ...deel } : f)));
  const verplaats = (i: number, richting: -1 | 1) =>
    setFases((prev) => {
      const j = i + richting;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const voegToe = () =>
    setFases((prev) => [
      ...prev,
      { id: nieuweId(`fase ${prev.length + 1}`, prev.map((f) => f.id)), naam: '', kleur: 'neutral', omschrijving: null, door_als: null },
    ]);

  const bewaar = async (lijst: CasusFaseDef[]) => {
    setFout('');
    try {
      await settings.mutateAsync({ id: initiatief.id, data: { casus_fases: lijst } });
    } catch (e) {
      setFout(errorDetail(e) || 'Opslaan is niet gelukt.');
    }
  };
  const opslaan = () => {
    if (!check()) return;
    // Een nieuwe fase krijgt een id uit zijn naam; bestaande houden hun id.
    const ids: string[] = [];
    const lijst = fases.map((f) => {
      const id = geldend.some((g) => g.id === f.id) ? f.id : nieuweId(f.naam, [...ids, ...geldend.map((g) => g.id)]);
      ids.push(id);
      return { ...f, id, naam: f.naam.trim() };
    });
    // Gelijk aan het voorstel: niets eigens opslaan, dan volgt het initiatief het voorstel.
    void bewaar(gelijk(lijst, voorstel) ? [] : lijst);
  };

  return (
    <nldd-container gap="16">
      <nldd-text size="sm" color="secondary">
        <p>
          De fases waar een casus doorheen gaat. Het bord op de RegelReis volgt deze lijst; bij een casus
          staat wat er in zijn fase gebeurt en wanneer hij door mag.
          {isVoorstel ? ' Dit is het voorstel; pas het aan en sla op om er een eigen funnel van te maken.' : ''}
        </p>
      </nldd-text>

      {fases.map((f, i) => (
        <FaseBlok
          key={f.id}
          naamFout={f.naam.trim() ? undefined : errors.naam}
          fase={f}
          nummer={i + 1}
          laatste={i === fases.length - 1}
          eerste={i === 0}
          enige={fases.length === 1}
          onZet={(deel) => zet(i, deel)}
          onOmhoog={() => verplaats(i, -1)}
          onOmlaag={() => verplaats(i, 1)}
          onWeg={() => setFases((prev) => prev.filter((_, j) => j !== i))}
        />
      ))}

      <nldd-container horizontal-alignment="left">
        <NlddButton variant="secondary" size="sm" startIcon="plus" onClick={voegToe} disabled={fases.length >= MAX_FASES} text="Fase toevoegen" />
      </nldd-container>

      {fout && <nldd-text size="sm" color="critical"><p>{fout}</p></nldd-text>}
      <nldd-container layout="row" gap="8" horizontal-alignment="right">
        {!isVoorstel && (
          <NlddButton variant="neutral-transparent" size="sm" onClick={() => void bewaar([])} disabled={settings.isPending} text="Terug naar het voorstel" />
        )}
        <NlddButton variant="secondary" size="sm" disabled={!dirty} onClick={() => setFases(geldend)} text="Herstel" />
        <NlddButton size="sm" onClick={opslaan} loading={settings.isPending} disabled={!dirty} text="Bewaar" />
      </nldd-container>
    </nldd-container>
  );
}

interface FaseProps {
  fase: CasusFaseDef;
  nummer: number;
  naamFout?: string;
  eerste: boolean;
  laatste: boolean;
  enige: boolean;
  onZet: (deel: Partial<CasusFaseDef>) => void;
  onOmhoog: () => void;
  onOmlaag: () => void;
  onWeg: () => void;
}

/** Eén fase: naam, kleur en volgorde op een regel, daaronder de teksten. */
function FaseBlok({ fase, nummer, naamFout, eerste, laatste, enige, onZet, onOmhoog, onOmlaag, onWeg }: FaseProps) {
  const phone = useIsPhone();
  // The color with an example of it: beside the name, or below it on a phone.
  const kleur = (
    <>
      <nldd-container width="160px">
        <Select size={phone ? 'md' : 'sm'} aria-label={`Kleur van fase ${nummer}`} options={KLEUREN} value={fase.kleur} onChange={(e) => onZet({ kleur: e.target.value })} />
      </nldd-container>
      <nldd-container width="120px" horizontal-alignment="left">
        {fase.naam.trim() && <nldd-tag text={fase.naam} color={leadColumnTagColor(fase.kleur)} size="sm" />}
      </nldd-container>
    </>
  );
  return (
    <nldd-box background="base">
      <nldd-container gap="8" padding="12">
        <nldd-container layout="row" gap="8" vertical-alignment="center">
          <nldd-container width="20px">
            <nldd-text size="sm" color="secondary"><p>{nummer}.</p></nldd-text>
          </nldd-container>
          <nldd-container grow width="0">
            <Input
              type="text"
              value={fase.naam}
              aria-label={`Naam van fase ${nummer}`}
              maxLength={60}
              placeholder="Naam van de fase"
              onChange={(e) => onZet({ naam: e.target.value })}
              error={naamFout}
            />
          </nldd-container>
          {!phone && kleur}
          <OrderActions name={`Fase ${nummer}`} first={eerste} last={laatste} onUp={onOmhoog} onDown={onOmlaag} onRemove={onWeg} removeDisabled={enige} />
        </nldd-container>
        {phone && <nldd-container layout="row" gap="8" vertical-alignment="center">{kleur}</nldd-container>}
        <TekstVak
          label="Wat er gebeurt"
          value={fase.omschrijving ?? ''}
          placeholder="Wat gebeurt er in deze fase?"
          onChange={(omschrijving) => onZet({ omschrijving })}
        />
        <nldd-form-field label={laatste ? 'Klaar als' : 'Door als'}>
          <Input
            type="text"
            value={fase.door_als ?? ''}
            maxLength={500}
            placeholder={laatste ? 'Wanneer is de casus klaar?' : 'Wanneer mag de casus door naar de volgende fase?'}
            onChange={(e) => onZet({ door_als: e.target.value })}
          />
        </nldd-form-field>
      </nldd-container>
    </nldd-box>
  );
}

/**
 * Een tekstvak van meer regels, als `nldd-multi-line-text-field`. Het element
 * meldt typen met een eigen `input`; de waarde gaat via de property, zodat
 * de cursor niet verspringt.
 */
function TekstVak({ label, value, placeholder, onChange }: { label: string; value: string; placeholder: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', (e) => onChange(eventValue(e)));
  useEffect(() => {
    const el = ref.current as (HTMLElement & { value?: string }) | null;
    if (el && el.value !== value) el.value = value;
  }, [value]);
  return (
    <nldd-form-field label={label}>
      <nldd-multi-line-text-field ref={ref} rows={2} width="full" placeholder={placeholder} maxlength={1000} />
    </nldd-form-field>
  );
}
