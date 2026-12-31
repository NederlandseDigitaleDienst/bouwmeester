import { useMemo, useRef, useState } from 'react';
import type { NLDDMoveEventDetail } from '@nldd/design-system/kanban';

import { NlddButton } from '@/components/nldd/NlddButton';
import { useFocusNaVerplaatsen, useNlddEvent } from '@/components/nldd/events';
import { useHaalUitKoelkast, useHeropenCasus, useUpdateCasus } from '@/hooks/useCasussen';
import { useLeads } from '@/hooks/useLeads';
import { useInitiatief } from '@/hooks/useInitiatieven';
import { CASUS_START_STAGE } from '@/types';
import type { Casus, CasusDetail, CasusFaseDef } from '@/types';
import { leadColumnTagColor } from '@/components/leads/stageColors';
import { CasusAfrondenModal } from './CasusAfrondenModal';
import { CasusCard } from './CasusCard';
import { heeftEisen } from './eisen';
import { uitStilstand } from './uitStilstand';
import { AfwijzenModal, KoelkastModal } from './KoelkastModal';
import { StartCasusModal } from './StartCasusModal';

/** De kolom van de koelkast: geen fase, de casus houdt zijn fase. */
const KOELKAST = '__koelkast__';
/** De kolom van afgewezen casussen: net zo, geen fase. */
const AFGEWEZEN = '__afgewezen__';

/** De kolom waar een casus staat: zijn fase, tenzij hij stilligt. */
const kolomVan = (c: Casus) => (c.afgewezen_sinds ? AFGEWEZEN : c.koelkast_sinds ? KOELKAST : c.fase);

/** Wat een fase inhoudt, als tooltip op het label van de kolom. */
function faseUitleg(f: CasusFaseDef, laatste: boolean): string | undefined {
  const delen = [f.omschrijving, f.door_als ? `${laatste ? 'Klaar' : 'Door'} als: ${f.door_als}` : null].filter(Boolean);
  return delen.length ? delen.join('\n') : undefined;
}

interface Props {
  casussen: Casus[];
  initiatiefId: string;
  onOpen: (casusId: string) => void;
}

/**
 * Het casusbord, in dezelfde opmaak als het leadbord: per fase een getinte
 * baan met een gekleurd label en een teller, kaartjes erin, en onderaan
 * "Nieuwe casus". Een casus sleep je naar een andere fase.
 *
 * Een casus begint altijd bij een lead (zie de backend): "Nieuwe casus" laat
 * kiezen uit de leads die in de startkolom staan en nog geen casus hebben, en
 * vraagt dan de startvoorwaarden. De nieuwe casus komt in de kolom waar je op
 * "Nieuwe casus" klikte.
 *
 * De kolommen zijn de casusfunnel van het initiatief (instellingen): naam en
 * kleur per fase, en de omschrijving en "door als" als tooltip op het label.
 *
 * Rechts staat de koelkast: casussen die even stilliggen. Sleep je er een
 * heen, dan vraagt het bord waarom en wanneer hij er naar verwachting uit
 * komt. De casus houdt zijn fase; sleep je hem terug naar een kolom, dan
 * komt hij uit de koelkast in die fase. Daarnaast staat Afgewezen, dat net zo
 * werkt: terugslepen heropent de casus.
 *
 * De lead van de casus volgt op het leadbord: naar Koelkast, Afgewezen, of
 * Done in de laatste fase.
 */
export function CasusFunnelBord({ casussen, initiatiefId, onOpen }: Props) {
  const updateCasus = useUpdateCasus();
  const uitKoelkast = useHaalUitKoelkast();
  const heropen = useHeropenCasus();
  // De casus waarvoor het koelkastvenster open is.
  const [naarKoelkast, setNaarKoelkast] = useState<Casus | null>(null);
  const [naarAfgewezen, setNaarAfgewezen] = useState<Casus | null>(null);
  // De startvragen: welke antwoorden op de kaartjes komen.
  const { data: initiatief } = useInitiatief(initiatiefId);
  const vragen = initiatief?.startvragen ?? [];
  // Wie alleen kijkt, start geen casus; de backend weigert het ook.
  const magStarten = initiatief?.access_level !== 'viewer';
  const fases = useMemo(() => initiatief?.casus_fases ?? [], [initiatief]);
  // De fase waarvoor het startvenster open is; null is dicht.
  const [nieuwIn, setNieuwIn] = useState<string | null>(null);
  // De casus die naar de laatste fase gaat en eerst zijn eindeisen naloopt.
  const [afronden, setAfronden] = useState<Casus | null>(null);
  const laatste = fases.length ? fases[fases.length - 1] : undefined;

  const { data: startLeads = [] } = useLeads({ initiatief_id: initiatiefId, stage: CASUS_START_STAGE });
  const klaar = useMemo(() => startLeads.filter((l) => !l.casus_id), [startLeads]);

  const perFase = useMemo(() => {
    const map: Record<string, Casus[]> = Object.fromEntries(fases.map((f) => [f.id, [] as Casus[]]));
    map[KOELKAST] = [];
    map[AFGEWEZEN] = [];
    for (const c of casussen) (map[kolomVan(c)] ??= []).push(c);
    for (const lijst of Object.values(map)) lijst.sort((a, b) => a.title.localeCompare(b.title, 'nl'));
    return map;
  }, [casussen, fases]);

  // Naar de laatste fase met eindeisen: eerst nalopen, de fase gaat mee
  // met het afronden. Anders meteen. Uit de koelkast gaat in dezelfde
  // wijziging mee (ook in het afrondvenster), zodat de casus nooit uit de
  // koelkast is zonder zijn nieuwe fase.
  const zetFase = (casus: Casus, fase: string) => {
    if (fase === laatste?.id && heeftEisen(casus.soorten ?? [], 'eind_eisen')) setAfronden(casus);
    else updateCasus.mutate({ id: casus.id, data: { fase, ...uitStilstand(casus) } });
  };

  const naarFase = (casusId: string, fase: string) => {
    const casus = casussen.find((c) => c.id === casusId);
    if (!casus) return;
    if (fase === KOELKAST) {
      if (!casus.koelkast_sinds) setNaarKoelkast(casus);
      return;
    }
    if (fase === AFGEWEZEN) {
      if (!casus.afgewezen_sinds) setNaarAfgewezen(casus);
      return;
    }
    if (casus.fase === fase) {
      // Terug in zijn eigen fase: alleen uit de koelkast, of heropenen.
      if (casus.afgewezen_sinds) heropen.mutate(casus.id);
      if (casus.koelkast_sinds) uitKoelkast.mutate(casus.id);
      return;
    }
    // Naar een andere fase, ook vanuit de koelkast: één wijziging. Vraagt de
    // fase eerst het afrondvenster, dan blijft hij bij annuleren in de koelkast.
    zetFase(casus, fase);
  };
  const bordRef = useRef<HTMLElement>(null);
  const houdFocus = useFocusNaVerplaatsen(bordRef);
  useNlddEvent(bordRef, 'move', (event) => {
    const { item, toColumn } = (event as CustomEvent<NLDDMoveEventDetail>).detail;
    const id = item.dataset.casusId;
    if (!id) return;
    houdFocus(item, `[data-casus-id="${id}"]`, toColumn);
    naarFase(id, toColumn);
  });
  const faseNaam = (id: string) => fases.find((f) => f.id === id)?.naam ?? id;
  const kolommen = [...fases.map((f, i) => ({ ...f, stil: false, leeg: 'Sleep casussen hierheen', laatsteFase: i === fases.length - 1 })), {
    id: KOELKAST,
    naam: 'Koelkast',
    kleur: 'hemelblauw',
    omschrijving: 'Casussen die even stilliggen, met waarom en wanneer ze er naar verwachting uit komen.',
    door_als: null,
    stil: true,
    leeg: 'Sleep een casus hierheen die even stilligt',
    laatsteFase: false,
  }, {
    id: AFGEWEZEN,
    naam: 'Afgewezen',
    kleur: 'critical',
    omschrijving: 'Casussen die niet doorgaan, met waarom en wiens keuze dat was. Terugslepen heropent ze.',
    door_als: null,
    stil: true,
    leeg: 'Sleep een casus hierheen die niet doorgaat',
    laatsteFase: false,
  }];

  const gestart = (casus: CasusDetail) => {
    // Gestart in de eerste fase; klikte je in een andere kolom, dan daarheen.
    if (nieuwIn && casus.fase !== nieuwIn) zetFase(casus, nieuwIn);
  };

  return (
    <nldd-container gap="16">
      {/* Zelfde samenvatting als boven het leadbord: totaal en per fase. */}
      <nldd-container layout="wrap" gap="8" vertical-alignment="center">
        <nldd-text size="sm"><p>{casussen.length} {casussen.length === 1 ? 'casus' : 'casussen'}</p></nldd-text>
        {kolommen.filter((f) => (perFase[f.id]?.length ?? 0) > 0).map((f) => (
          <nldd-tag key={f.id} text={`${f.naam}: ${perFase[f.id].length}`} color={leadColumnTagColor(f.kleur)} size="sm" />
        ))}
      </nldd-container>

      <nldd-kanban ref={bordRef} accessible-label="Casussen per fase">
        {kolommen.map((f) => {
          const kaartjes = perFase[f.id] ?? [];
          const uitleg = faseUitleg(f, f.laatsteFase);
          return (
            <nldd-kanban-column key={f.id} value={f.id} text={f.naam}>
              <nldd-container slot="header" layout="row" gap="8" vertical-alignment="center">
                <nldd-tag text={f.naam} color={leadColumnTagColor(f.kleur)} size="sm" {...(uitleg ? { title: uitleg } : {})} />
                <nldd-text size="xs" color="secondary"><p>{kaartjes.length}</p></nldd-text>
              </nldd-container>
              {kaartjes.map((c) => (
                <CasusCard
                  key={c.id}
                  casus={c}
                  onClick={() => onOpen(c.id)}
                  vragen={vragen}
                  {...(f.stil ? { faseNaam: faseNaam(c.fase) } : {})}
                />
              ))}
              <nldd-container slot="footer" gap="8">
                {kaartjes.length === 0 && (
                  <nldd-text size="xs" color="secondary" horizontal-alignment="center"><p>{f.leeg}</p></nldd-text>
                )}
                {!f.stil && magStarten && (
                  <NlddButton
                    text="Nieuwe casus"
                    startIcon="plus"
                    variant="neutral-transparent"
                    size="sm"
                    onClick={() => setNieuwIn(f.id)}
                    width="full"
                  />
                )}
              </nldd-container>
            </nldd-kanban-column>
          );
        })}
      </nldd-kanban>

      <StartCasusModal
        key={nieuwIn ?? 'dicht'}
        lead={null}
        kiesUit={klaar}
        open={!!nieuwIn}
        onClose={() => setNieuwIn(null)}
        onStarted={gestart}
      />
      <KoelkastModal casus={naarKoelkast} onClose={() => setNaarKoelkast(null)} />
      <AfwijzenModal casus={naarAfgewezen} onClose={() => setNaarAfgewezen(null)} />
      <CasusAfrondenModal casus={afronden} fase={afronden ? laatste ?? null : null} onClose={() => setAfronden(null)} />
    </nldd-container>
  );
}
