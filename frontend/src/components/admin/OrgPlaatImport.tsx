import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorDetail } from '@/api/client';
import type { OrgPlaatImportResultaat } from '@/api/orgplaten';
import { FileUpload } from '@/components/common/FileUpload';
import { Input } from '@/components/common/Input';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { importVan, leesSvgPlaat, SvgImportFout, type SvgPlaat } from '@/components/orgplaat/svgImport';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useImportOrgplaten } from '@/hooks/useOrgplaten';
import { useKringen } from '@/hooks/useSmoelenboek';
import type { OrgPlaat } from '@/types/orgplaat';

interface Gelezen {
  bestand: string;
  plaat: SvgPlaat;
  peildatum: string;
}

const PERSOON = new Set(['chip', 'mini']);
const aantal = (n: number, een: string, meer: string) => `${n} ${n === 1 ? een : meer}`;

function samenvatting({ plaat }: Gelezen): string {
  const namen = plaat.nodes.filter((n) => PERSOON.has(n.kind)).length;
  return [
    aantal(plaat.nodes.length - namen, 'vak', 'vakken'),
    aantal(namen, 'naam', 'namen'),
    aantal(plaat.edges.length, 'lijn', 'lijnen'),
    plaat.lijnenOvergeslagen > 0 && `${aantal(plaat.lijnenOvergeslagen, 'lijn', 'lijnen')} niet herkend`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** What uploading does to a plate that is already there. */
function gevolg(datum: string, bekend: OrgPlaat[]): string {
  const er = bekend.find((p) => p.soort === 'gedateerd' && p.peildatum === datum);
  if (!er) return '';
  return er.bevroren_at
    ? 'Deze plaat staat er al en is bevroren. Hij verandert niet.'
    : 'Deze plaat staat er al. De tekening uit dit bestand komt ervoor in de plaats; koppelingen blijven staan.';
}

/** Upload plates: the SVG you can download from a plate, or an export file. */
export function OrgPlaatImport({ platen: bekend }: { platen: OrgPlaat[] }) {
  const navigate = useNavigate();
  const { data: kringen = [] } = useKringen();
  const importeer = useImportOrgplaten();
  const [kringId, setKringId] = useState('');
  const [svgs, setSvgs] = useState<Gelezen[]>([]);
  const [json, setJson] = useState<unknown>(null);
  const [resultaat, setResultaat] = useState<OrgPlaatImportResultaat | null>(null);
  const [fout, setFout] = useState('');
  // A new key empties the file field after an upload.
  const [ronde, setRonde] = useState(0);

  const kies = async (files: File[]) => {
    setFout('');
    setResultaat(null);
    setSvgs([]);
    setJson(null);
    const gelezen: Gelezen[] = [];
    for (const file of files) {
      const bron = await file.text();
      try {
        if (file.name.toLowerCase().endsWith('.json')) {
          if (files.length > 1) throw new SvgImportFout('Kies een JSON-bestand apart van andere bestanden.');
          setJson(JSON.parse(bron));
          return;
        }
        const plaat = leesSvgPlaat(bron, file.name, bekend);
        gelezen.push({ bestand: file.name, plaat, peildatum: plaat.peildatum ?? '' });
      } catch (e) {
        setFout(`${file.name}: ${e instanceof SvgImportFout ? e.message : 'Dit bestand is niet te lezen.'}`);
        return;
      }
    }
    setSvgs(gelezen.sort((a, b) => a.peildatum.localeCompare(b.peildatum)));
  };

  const { errors, check } = useFormCheck(
    Object.fromEntries(
      svgs.map((s, i) => [
        `datum-${i}`,
        !s.peildatum
          ? 'Een peildatum moet ingevuld zijn.'
          : svgs.some((t, j) => j < i && t.peildatum === s.peildatum) && 'Elke plaat moet een eigen peildatum hebben.',
      ]),
    ),
  );

  const start = async () => {
    if (!svgs.length && json === null) {
      setFout('Er moet een bestand gekozen zijn.');
      return;
    }
    if (!check()) return;
    setFout('');
    try {
      setResultaat(await importeer.mutateAsync({ body: json ?? importVan(svgs, bekend), kringId: kringId || undefined }));
      setSvgs([]);
      setJson(null);
      setRonde((n) => n + 1);
    } catch (e) {
      setFout(errorDetail(e) || 'Uploaden is niet gelukt.');
    }
  };

  const nieuwste = resultaat && [...resultaat.aangemaakt, ...resultaat.bijgewerkt].sort().pop();

  return (
    <nldd-card>
      <nldd-container gap="12" padding="24" sm-padding="16">
        <nldd-title size="display-5"><h3>Orgplaten uploaden</h3></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>Kies een of meer platen die als SVG uit een orgplaat zijn gedownload, met alle namen erop.</p>
        </nldd-text>
        <FileUpload key={ronde} accept=".svg,.json" label="Kies orgplaten" onFilesSelect={kies} />
        {svgs.map((s, i) => (
          <nldd-container key={s.bestand} gap="4">
            <nldd-text size="sm" weight="medium"><p>{s.plaat.titel || s.bestand}</p></nldd-text>
            <nldd-text size="xs" color="secondary"><p>{samenvatting(s)}</p></nldd-text>
            <nldd-container max-width="240px">
              <Input
                label="Peildatum"
                type="date"
                required
                value={s.peildatum}
                error={errors[`datum-${i}`]}
                onChange={(e) => {
                  const peildatum = e.target.value;
                  setSvgs((alle) => alle.map((a, j) => (j === i ? { ...a, peildatum } : a)));
                }}
              />
            </nldd-container>
            {gevolg(s.peildatum, bekend) && (
              <nldd-text size="xs" color="secondary"><p>{gevolg(s.peildatum, bekend)}</p></nldd-text>
            )}
          </nldd-container>
        ))}
        <Select
          label="Kring"
          value={kringId}
          onChange={(e) => setKringId(e.target.value)}
          options={[{ value: '', label: 'Geen kring' }, ...kringen.map((k) => ({ value: k.id, label: k.naam }))]}
        />
        <nldd-container layout="row">
          <NlddButton text="Upload" variant="primary" size="sm" loading={importeer.isPending} onClick={start} />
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
        {nieuwste && (
          <nldd-container layout="row">
            <NlddButton
              text="Vergelijken met de organisatie"
              variant="secondary"
              size="sm"
              onClick={() => navigate(`/orgplaat/${encodeURIComponent(nieuwste)}/vergelijken`)}
            />
          </nldd-container>
        )}
      </nldd-container>
    </nldd-card>
  );
}
