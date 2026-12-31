import { useState } from 'react';
import { errorDetail } from '@/api/client';
import type { OrgPlaatImportResultaat } from '@/api/orgplaten';
import { FileUpload } from '@/components/common/FileUpload';
import { Input } from '@/components/common/Input';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useImportOrgplaten, useNieuweOrgplaat, useOrgplaten } from '@/hooks/useOrgplaten';
import { useKringen } from '@/hooks/useSmoelenboek';
import { OrgPlaatKoppelen } from './OrgPlaatKoppelen';
import { useFormCheck } from '@/hooks/useFormCheck';

/** Import plates from an export file, and start a new dated plate. */
export function OrgPlaatBeheer() {
  const { data: kringen = [] } = useKringen();
  const { data: orgplaten, isLoading } = useOrgplaten();
  const heeftPlaten = (orgplaten?.platen.length ?? 0) > 0;
  const importeer = useImportOrgplaten();
  const nieuw = useNieuweOrgplaat();
  const [kringId, setKringId] = useState('');
  const [bestand, setBestand] = useState<{ naam: string; inhoud: unknown } | null>(null);
  const [resultaat, setResultaat] = useState<OrgPlaatImportResultaat | null>(null);
  const [fout, setFout] = useState('');
  const [plaat, setPlaat] = useState({ slug: '', peildatum: '', nav: '', titel: '' });
  const [nieuwFout, setNieuwFout] = useState('');
  const [nieuwKlaar, setNieuwKlaar] = useState('');

  const kies = async (file: File) => {
    setFout('');
    setResultaat(null);
    try {
      setBestand({ naam: file.name, inhoud: JSON.parse(await file.text()) });
    } catch {
      setBestand(null);
      setFout('Dit bestand is geen geldige JSON.');
    }
  };

  const start = async () => {
    if (!bestand) {
      setFout('Er moet een bestand gekozen zijn.');
      return;
    }
    setFout('');
    try {
      setResultaat(await importeer.mutateAsync({ body: bestand.inhoud, kringId: kringId || undefined }));
    } catch (e) {
      setFout(errorDetail(e) || 'Importeren is niet gelukt.');
    }
  };

  const { errors, check } = useFormCheck({
    peildatum: !plaat.peildatum && 'Een peildatum moet ingevuld zijn.',
    slug: !plaat.slug && 'Een korte naam moet ingevuld zijn.',
    nav: !plaat.nav && 'Een naam voor de navigatie moet ingevuld zijn.',
    titel: !plaat.titel && 'Een titel moet ingevuld zijn.',
  });

  const maakNieuw = async () => {
    if (!check()) return;
    setNieuwFout('');
    setNieuwKlaar('');
    try {
      await nieuw.mutateAsync(plaat);
      setNieuwKlaar(`Plaat ${plaat.slug} staat klaar. De vorige is nu bevroren.`);
      setPlaat({ slug: '', peildatum: '', nav: '', titel: '' });
    } catch (e) {
      setNieuwFout(errorDetail(e) || 'Aanmaken is niet gelukt.');
    }
  };

  if (isLoading) return null;

  return (
    <nldd-container gap="24">
      {(!heeftPlaten || resultaat) && (
        <nldd-card>
          <nldd-container gap="12" padding="24" sm-padding="16">
            <nldd-title size="display-5"><h3>Orgplaten importeren</h3></nldd-title>
            <nldd-text size="sm" color="secondary">
              <p>Eenmalig: haal de platen over uit nldd-org. Daarna verdwijnt dit blok.</p>
            </nldd-text>
            <FileUpload accept=".json" label="Kies import.json" onFileSelect={kies} />
            <Select
              label="Kring"
              value={kringId}
              onChange={(e) => setKringId(e.target.value)}
              options={[{ value: '', label: 'Geen kring' }, ...kringen.map((k) => ({ value: k.id, label: k.naam }))]}
            />
            <nldd-container layout="row">
              <NlddButton
                text="Importeren"
                variant="primary"
                size="sm"
                loading={importeer.isPending}
                onClick={start}
              />
            </nldd-container>
            {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
            {resultaat && (
              <nldd-text size="sm">
                <p>Nieuw: {resultaat.aangemaakt.length}. Bijgewerkt: {resultaat.bijgewerkt.length}. Ongewijzigd:{' '}
                {resultaat.ongewijzigd.length}.
                {resultaat.bevroren_overgeslagen.length > 0 &&
                  ` Bevroren en anders, overgeslagen: ${resultaat.bevroren_overgeslagen.join(', ')}.`}
                {resultaat.ongekoppelde_personen > 0 && ` ${resultaat.ongekoppelde_personen} namen zijn nog niet gekoppeld, zie hieronder.`}</p>
              </nldd-text>
            )}
          </nldd-container>
        </nldd-card>
      )}

      <OrgPlaatKoppelen />

      {heeftPlaten && (
        <nldd-card>
          <nldd-container gap="12" padding="24" sm-padding="16">
            <nldd-title size="display-5"><h3>Nieuwe gedateerde plaat</h3></nldd-title>
            <nldd-text size="sm" color="secondary">
              <p>Kopieert de nieuwste plaat. Die wordt daarna bevroren.</p>
            </nldd-text>
            <nldd-container layout="grid" column-count={1} sm-column-count={2} gap="12">
              <Input label="Peildatum" type="date" value={plaat.peildatum} onChange={(e) => setPlaat((p) => ({ ...p, peildatum: e.target.value }))} required error={errors.peildatum} />
              <Input label="Korte naam in de URL" placeholder="bijv. 2027-01-15" value={plaat.slug} onChange={(e) => setPlaat((p) => ({ ...p, slug: e.target.value.toLowerCase() }))} required error={errors.slug} />
              <Input label="Naam in de navigatie" placeholder="bijv. 15 jan 2027" value={plaat.nav} onChange={(e) => setPlaat((p) => ({ ...p, nav: e.target.value }))} required error={errors.nav} />
              <Input label="Titel" value={plaat.titel} onChange={(e) => setPlaat((p) => ({ ...p, titel: e.target.value }))} required error={errors.titel} />
            </nldd-container>
            <nldd-container layout="row">
              <NlddButton
                text="Plaat maken"
                variant="primary"
                size="sm"
                loading={nieuw.isPending}
                onClick={maakNieuw}
              />
            </nldd-container>
            {nieuwFout && <nldd-banner variant="critical" size="sm" text={nieuwFout} />}
            {nieuwKlaar && <nldd-banner variant="success" size="sm" text={nieuwKlaar} />}
          </nldd-container>
        </nldd-card>
      )}
    </nldd-container>
  );
}
