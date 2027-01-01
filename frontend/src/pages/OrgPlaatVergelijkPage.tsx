import { Fragment, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { errorDetail } from '@/api/client';
import type { OrgPlaatOvername, OrgPlaatOvernameResultaat, OrgPlaatVergelijking, VakKoppeling } from '@/api/orgplaten';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { Input } from '@/components/common/Input';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { KeuzeLijst, type Keuze } from '@/components/orgplaat/vergelijk/KeuzeLijst';
import { NieuweEenheidModal } from '@/components/orgplaat/vergelijk/NieuweEenheidModal';
import { Uitklap } from '@/components/orgplaat/vergelijk/Uitklap';
import { VakRij, type VakOptie } from '@/components/orgplaat/vergelijk/VakRij';
import { todayIso } from '@/components/orgplaat/vergelijk/vandaag';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useKoppelOrgplaatVakken, useNeemOrgplaatOver, useOrgplaatVergelijking } from '@/hooks/useOrgplaten';
import { useSamenwerkingsverbanden } from '@/hooks/useSamenwerkingsverbanden';

const aantal = (n: number, een: string, meer: string) => `${n} ${n === 1 ? een : meer}`;

const plekKey = (p: OrgPlaatVergelijking['andere_plek'][number]) => `plek:${p.eenheid.id}:${p.naar.id}`;
const naamKey = (n: OrgPlaatVergelijking['andere_naam'][number]) => `naam:${n.eenheid.id}`;
const persoonKey = (p: OrgPlaatVergelijking['persoon_elders'][number]) => `persoon:${p.person_id}:${p.naar.id}`;

/** What happens to someone, in words: a move, or a second place on top. */
function persoonUitleg(p: OrgPlaatVergelijking['persoon_elders'][number]): string {
  const nu = p.nu.map((n) => n.pad).join(' en ');
  if (p.verhuist_van) return `Van ${nu} naar ${p.naar.pad}`;
  const erbij = `Komt ${p.ingehuurd ? 'als ingehuurd ' : ''}bij ${p.naar.pad}`;
  return nu ? `${erbij}, en blijft bij ${nu}` : erbij;
}

function resultaatTekst(r: OrgPlaatOvernameResultaat): string {
  const delen = [
    r.aangemaakt && `${aantal(r.aangemaakt, 'eenheid', 'eenheden')} aangemaakt`,
    r.verplaatst && `${aantal(r.verplaatst, 'eenheid', 'eenheden')} verplaatst`,
    r.hernoemd && `${aantal(r.hernoemd, 'eenheid', 'eenheden')} hernoemd`,
    r.geplaatst && `${aantal(r.geplaatst, 'persoon', 'personen')} geplaatst`,
  ].filter(Boolean);
  return delen.length ? `${delen.join(', ')}.` : 'Er is niets gewijzigd.';
}

/**
 * An org plate beside the organisation. First what each box stands for, then
 * what differs. Nothing changes until someone ticks it and confirms.
 */
export default function OrgPlaatVergelijkPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { data: stand, isLoading, isLoadingError, refetch } = useOrgplaatVergelijking(slug);
  const { data: eenheden = [] } = useOrganisatieFlat();
  const { data: svbs = [] } = useSamenwerkingsverbanden();
  const koppel = useKoppelOrgplaatVakken(slug);
  const overnemen = useNeemOrgplaatOver(slug);
  const [gekozen, setGekozen] = useState<Set<string>>(new Set());
  const [nieuwVak, setNieuwVak] = useState<OrgPlaatVergelijking['onbekend'][number] | null>(null);
  const [per, setPer] = useState(todayIso());
  const [bevestig, setBevestig] = useState(false);
  const [fout, setFout] = useState('');
  const [resultaat, setResultaat] = useState<OrgPlaatOvernameResultaat | null>(null);
  const { errors, check } = useFormCheck({
    per: !per ? 'Een datum moet ingevuld zijn.' : per > todayIso() && 'De datum moet vandaag of eerder zijn.',
  });

  const opties = useMemo<VakOptie[]>(() => {
    const perId = new Map(eenheden.map((e) => [e.id, e]));
    return [
      ...eenheden.map((e) => {
        const boven = e.parent_id ? perId.get(e.parent_id) : undefined;
        return { value: `eenheid:${e.id}`, label: boven ? `${e.naam} (${boven.naam})` : e.naam };
      }),
      ...svbs.map((s) => ({ value: `svb:${s.id}`, label: `${s.naam} (samenwerkingsverband)` })),
    ];
  }, [eenheden, svbs]);

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isLoadingError || !stand) return <LoadError what="De vergelijking" onRetry={refetch} />;

  const zet = (keys: string[], aan: boolean) =>
    setGekozen((oud) => {
      const nieuw = new Set(oud);
      for (const k of keys) {
        if (aan) nieuw.add(k);
        else nieuw.delete(k);
      }
      return nieuw;
    });

  const bewaarVak = (k: VakKoppeling) => {
    setFout('');
    koppel.mutate([k], { onError: (e) => setFout(errorDetail(e) || 'Koppelen is niet gelukt.') });
  };

  const voerUit = async (body: OrgPlaatOvername) => {
    setFout('');
    setResultaat(null);
    try {
      setResultaat(await overnemen.mutateAsync(body));
      setGekozen(new Set());
    } catch (e) {
      setFout(errorDetail(e) || 'Overnemen is niet gelukt.');
    }
    setBevestig(false);
    setNieuwVak(null);
  };

  // Count only what is still there: a choice above can make a row disappear.
  const plekken = stand.andere_plek.filter((p) => gekozen.has(plekKey(p)));
  const namen = stand.andere_naam.filter((n) => gekozen.has(naamKey(n)));
  const personen = stand.persoon_elders.filter((p) => gekozen.has(persoonKey(p)));
  const totaal = plekken.length + namen.length + personen.length;
  const verschillen = stand.andere_plek.length + stand.andere_naam.length + stand.persoon_elders.length;

  const plekKeuzes: Keuze[] = stand.andere_plek.map((p) => ({
    key: plekKey(p),
    titel: p.eenheid.naam,
    uitleg: `Van ${p.nu ?? 'nergens'} naar ${p.naar.pad}`,
  }));
  const naamKeuzes: Keuze[] = stand.andere_naam.map((n) => ({
    key: naamKey(n),
    titel: n.op_plaat,
    uitleg: `Heet nu ${n.eenheid.naam}${n.plaat_is_ouder ? '. Die naam is nieuwer dan de plaat.' : ''}`,
  }));
  const persoonKeuzes: Keuze[] = stand.persoon_elders.map((p) => ({ key: persoonKey(p), titel: p.naam, uitleg: persoonUitleg(p) }));
  const gekoppeld = stand.vakken.filter((v) => v.soort !== 'los');
  const nietOpPlaat = stand.eenheid_niet_op_plaat.length + stand.persoon_niet_op_plaat.length;
  const alleenLezen = !stand.kan_overnemen;

  return (
    <nldd-container gap="32">
      <nldd-container gap="8">
        <nldd-title size="display-3"><h2>{stand.titel}</h2></nldd-title>
        <nldd-text color="secondary">
          <p>Waar de plaat en de organisatie in Bouwmeester verschillen. Er verandert niets tot je het aanvinkt en bevestigt.</p>
        </nldd-text>
      </nldd-container>

      {alleenLezen && stand.reden && <nldd-banner variant="neutral" size="sm" text={stand.reden} />}
      {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
      {resultaat && (
        <nldd-banner
          variant={resultaat.niet_gelukt.length ? 'warning' : 'success'}
          size="sm"
          text={resultaatTekst(resultaat)}
        />
      )}
      {resultaat && resultaat.niet_gelukt.length > 0 && (
        <nldd-list appearance="box-tinted" accessible-label="Niet gelukt">
          {resultaat.niet_gelukt.map((n, i) => (
            <nldd-list-item key={i}>
              <nldd-text-cell text={`Niet gelukt: ${n.wat}`} supporting-text={n.waarom} />
            </nldd-list-item>
          ))}
        </nldd-list>
      )}

      {stand.onbekend.length + stand.vervallen.length > 0 && (
        <nldd-container gap="12">
          <nldd-container gap="4">
            <nldd-title size="display-5">
              <h2>{`Onbekende vakken (${stand.onbekend.length + stand.vervallen.length})`}</h2>
            </nldd-title>
            <nldd-text size="sm" color="secondary">
              <p>
                Zeg waar deze vakken voor staan. Een keuze geldt meteen en blijft bewaard.
                {stand.wacht > 0 &&
                  ` ${aantal(stand.wacht, 'eenheid ligt', 'eenheden liggen')} in een onbekend vak; de plek daarvan vergelijk ik daarna.`}
              </p>
            </nldd-text>
          </nldd-container>
          <nldd-container gap="12">
            {stand.onbekend.map((v, i) => (
              <Fragment key={v.node_id}>
                {i > 0 && <nldd-divider />}
                <VakRij
                  nodeId={v.node_id}
                  label={v.label}
                  uitleg={v.onder ? `In het vak van ${v.onder.pad}` : 'Ligt in geen ander vak'}
                  suggesties={v.suggesties}
                  opties={opties}
                  bezig={koppel.isPending}
                  onNieuw={v.onder && !alleenLezen ? () => setNieuwVak(v) : undefined}
                  onKoppel={bewaarVak}
                />
              </Fragment>
            ))}
            {stand.vervallen.map((v, i) => (
              <Fragment key={v.node_id}>
                {i + stand.onbekend.length > 0 && <nldd-divider />}
                <VakRij
                  nodeId={v.node_id}
                  label={v.label}
                  uitleg={v.naam ? `Gekoppeld aan ${v.naam}, en die is beëindigd` : 'Gekoppeld aan iets dat niet meer bestaat'}
                  opties={opties}
                  bezig={koppel.isPending}
                  onKoppel={bewaarVak}
                />
              </Fragment>
            ))}
          </nldd-container>
        </nldd-container>
      )}

      <KeuzeLijst
        titel="Hangt ergens anders"
        uitleg="Op de plaat ligt deze eenheid in een ander vak dan in Bouwmeester. Mensen en alles eronder gaan mee."
        keuzes={plekKeuzes}
        gekozen={gekozen}
        onZet={zet}
        alleenLezen={alleenLezen}
      />
      <KeuzeLijst
        titel="Heet anders"
        uitleg="De eenheid krijgt de naam van de plaat. De oude naam blijft in de historie."
        keuzes={naamKeuzes}
        gekozen={gekozen}
        onZet={zet}
        alleenLezen={alleenLezen}
      />
      <KeuzeLijst
        titel="Mensen op een andere plek"
        uitleg="Alleen mensen die aan een naam op de plaat gekoppeld zijn, of met hun volledige naam op de plaat staan."
        keuzes={persoonKeuzes}
        gekozen={gekozen}
        onZet={zet}
        alleenLezen={alleenLezen}
      />

      {verschillen === 0 && stand.onbekend.length + stand.vervallen.length === 0 && (
        <EmptyState
          icon="check-mark"
          title="Geen verschillen gevonden"
          description="Alles wat op deze plaat aan de organisatie gekoppeld is, staat in Bouwmeester op dezelfde plek."
        />
      )}

      {verschillen > 0 && !alleenLezen && (
        <nldd-container gap="16">
          <nldd-container max-width="240px">
            <Input label="Geldt vanaf" type="date" required value={per} error={errors.per} onChange={(e) => setPer(e.target.value)} />
          </nldd-container>
          <nldd-container layout="row">
            <NlddButton
              text={totaal ? `Neem ${aantal(totaal, 'wijziging', 'wijzigingen')} over` : 'Neem wijzigingen over'}
              variant="primary"
              onClick={() => {
                if (!totaal) setFout('Er moet minstens één verschil aangevinkt zijn.');
                else if (check()) {
                  setFout('');
                  setBevestig(true);
                }
              }}
            />
          </nldd-container>
        </nldd-container>
      )}

      <nldd-container gap="8">
        {nietOpPlaat > 0 && (
          <Uitklap
            titel={`Niet op de plaat (${nietOpPlaat})`}
            uitleg="Wel in Bouwmeester, niet getekend. Een plaat hoeft niet compleet te zijn."
          >
            <nldd-list appearance="box-tinted" accessible-label="Niet op de plaat">
              {stand.eenheid_niet_op_plaat.map((e) => (
                <nldd-list-item key={e.eenheid.id}>
                  <nldd-text-cell text={e.eenheid.naam} supporting-text={`Hangt onder ${e.onder}`} />
                </nldd-list-item>
              ))}
              {stand.persoon_niet_op_plaat.map((p) => (
                <nldd-list-item key={p.person_id}>
                  <nldd-text-cell text={p.naam} supporting-text={p.eenheid} />
                </nldd-list-item>
              ))}
            </nldd-list>
          </Uitklap>
        )}
        {stand.vakken.length > 0 && (
          <Uitklap
            titel={`Herkende vakken (${gekoppeld.length})`}
            uitleg="Waar elk vak voor staat. Klopt er een niet, kies dan iets anders."
          >
            <nldd-container gap="12">
              {stand.vakken.map((v, i) => (
                <Fragment key={v.node_id}>
                  {i > 0 && <nldd-divider />}
                  <VakRij
                    nodeId={v.node_id}
                    label={v.label}
                    uitleg={
                      v.soort === 'los'
                        ? 'Alleen een tekening'
                        : `Is ${v.pad ?? v.naam ?? ''}${v.vast ? '' : ', herkend aan de naam'}`
                    }
                    los={v.soort === 'los' && v.vast}
                    opties={opties}
                    bezig={koppel.isPending}
                    onKoppel={bewaarVak}
                  />
                </Fragment>
              ))}
            </nldd-container>
          </Uitklap>
        )}
      </nldd-container>

      <nldd-container layout="row">
        <NlddButton
          text="Terug naar de plaat"
          variant="secondary"
          onClick={() => navigate(`/orgplaat/${encodeURIComponent(slug)}`)}
        />
      </nldd-container>

      {nieuwVak && (
        <NieuweEenheidModal
          key={nieuwVak.node_id}
          vak={nieuwVak}
          bezig={overnemen.isPending}
          onSluit={() => setNieuwVak(null)}
          onMaak={(eenheid, sinds) => voerUit({ per: sinds, nieuw: [eenheid] })}
        />
      )}
      <ConfirmDialog
        open={bevestig}
        onClose={() => setBevestig(false)}
        title={`${aantal(totaal, 'wijziging', 'wijzigingen')} overnemen in de organisatie?`}
        confirmLabel="Neem over"
        cancelLabel="Annuleer"
        loading={overnemen.isPending}
        onConfirm={() =>
          voerUit({
            per,
            verplaats: plekken.map((p) => ({ eenheid_id: p.eenheid.id, naar_id: p.naar.id })),
            hernoem: namen.map((n) => ({ eenheid_id: n.eenheid.id, naam: n.op_plaat })),
            plaats: personen.map((p) => ({
              person_id: p.person_id,
              naar_id: p.naar.id,
              ingehuurd: p.ingehuurd,
              verhuist_van: p.verhuist_van,
            })),
          })
        }
      >
        Dit verandert wie waar hangt, en daarmee ook wie wat mag zien en wijzigen. De oude plek blijft in de historie.
      </ConfirmDialog>
    </nldd-container>
  );
}
