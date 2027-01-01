import { useState } from 'react';

import { DingLink } from '@/components/common/DingLink';
import { PersonRow } from '@/components/people/PersonRow';
import { casusPath } from '@/utils/initiatiefRoutes';
import { Modal } from '@/components/common/Modal';
import { DetailVenster } from '@/components/common/DetailVenster';
import { Eigenschap, Eigenschappen, KeuzeVeld, TekstVeld, Waarde } from '@/components/common/DetailVelden';
import { NlddActionText } from '@/components/nldd/NlddLink';
import { PersonName } from '@/components/people/PersonName';
import { DetailSection } from '@/components/common/DetailSection';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { MattermostChannelsSection } from '@/components/mattermost/MattermostChannelsSection';
import { CasusKanaalberichten } from '@/components/mattermost/CasusKanaalberichten';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useHaalUitKoelkast, useHeropenCasus, useRemoveCasusTeamlid, useUpdateCasus } from '@/hooks/useCasussen';
import { formatDateLong, isOverdue } from '@/utils/dates';
import { stilstandLabel } from '@/components/common/stilstand';
import { AfwijzenModal, KoelkastModal } from './KoelkastModal';
import { CASUS_TYPE_LABELS, CASUSTEAM_ROL_LABELS } from '@/types';
import { useCasusFases } from '@/hooks/useCasusFases';
import { useInitiatief } from '@/hooks/useInitiatieven';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import type { CasusDetail, CasusUpdate } from '@/types';
import { CasusTeamModal } from './CasusTeamModal';
import { antwoordTekst } from './startvragen';
import { CasusSoortenKiezer, CasusSoortTags } from './CasusSoorten';
import { CasusAfrondenModal } from './CasusAfrondenModal';
import { EisenMomentopname } from './EisenNalopen';
import { heeftEisen } from './eisen';
import { useCasusSoorten, useZetCasusSoorten } from '@/hooks/useCasusSoorten';

/**
 * Het venster van een casus: alles naast het werk. Opent met Casusgegevens in
 * de kop van het casusoverzicht (CasusOverzicht).
 */
export function CasusInfo({ casus, onClose }: { casus: CasusDetail; onClose: () => void }) {
  const updateCasus = useUpdateCasus();
  // De fases uit de casusfunnel van het initiatief (instellingen).
  const fases = useCasusFases(casus.initiatief_id ?? null);
  const faseIndex = fases.findIndex((f) => f.id === casus.fase);
  const huidige = faseIndex >= 0 ? fases[faseIndex] : undefined;
  const faseOptions = fases.length
    ? fases.map((f) => ({ value: f.id, label: f.naam }))
    : [{ value: casus.fase, label: casus.fase }];
  const { data: alleSoorten } = useCasusSoorten(casus.initiatief_id ?? null);
  const zetSoorten = useZetCasusSoorten();
  const removeTeamlid = useRemoveCasusTeamlid();
  const { openLeadDetail } = useLeadDetail();
  /** Wat er via Toevoegen open staat. */
  const [nieuw, setNieuw] = useState<'team' | 'soort' | 'kanaal' | null>(null);
  const sv = casus.startvoorwaarden ?? {};
  const antwoorden = (sv.antwoorden ?? []).filter((a) => antwoordTekst(a.waarde));
  const heeftStart =
    !!sv.casustype || antwoorden.length > 0 || !!sv.acceptatiecriteria?.length || !!sv.start_eisen?.length || !!sv.toelichting;
  // Naar de laatste fase met eindeisen: eerst nalopen. Annuleer zet de
  // keuzelijst terug op de fase die de casus heeft (opnieuw mounten).
  const laatste = fases.length ? fases[fases.length - 1] : undefined;
  const [afronden, setAfronden] = useState(false);
  const [herstel, setHerstel] = useState(0);
  const eindEisen = casus.eind_eisen ?? [];
  // Wie de casus mag wijzigen: bijdrager, eigenaar of de trekker, geen
  // kijker (require_can_change_casus). Dat geldt voor de koelkast en voor
  // een kanaal koppelen, dat casusinhoud naar Mattermost stuurt. De backend
  // weigert het ook.
  const { data: initiatief } = useInitiatief(casus.initiatief_id ?? undefined);
  const { currentPerson } = useCurrentPerson();
  const kanWijzigen =
    !casus.initiatief_id ||
    initiatief?.access_level === 'eigenaar' ||
    initiatief?.access_level === 'contributor' ||
    casus.team.some((lid) => lid.rol === 'trekker' && lid.person_id === currentPerson?.id);
  const uitKoelkast = useHaalUitKoelkast();
  const [koelkast, setKoelkast] = useState(false);
  // In de koelkast staat de fase vast; de backend weigert een andere (409).
  // Op het bord sleep je hem uit de koelkast naar een fase, in één keer.
  const inKoelkast = !!casus.koelkast_sinds;
  // Afgewezen werkt net zo: de fase staat vast tot de casus heropend is.
  const heropen = useHeropenCasus();
  const [afwijzen, setAfwijzen] = useState(false);
  const afgewezen = !!casus.afgewezen_sinds;

  const zet = (data: CasusUpdate) => updateCasus.mutateAsync({ id: casus.id, data });
  const kiesFase = (fase: string) => {
    if (fase === laatste?.id && heeftEisen(casus.soorten ?? [], 'eind_eisen')) setAfronden(true);
    else return zet({ fase });
  };
  const faseVast = inKoelkast || afgewezen || !kanWijzigen;
  const trekker = casus.team.find((lid) => lid.rol === 'trekker');

  return (
    <>
    <DetailVenster
      id={casus.id}
      open
      onClose={onClose}
      soort="Casus"
      titel={casus.title}
      link={casus.initiatief_id ? casusPath(casus.initiatief_id, casus.id) : undefined}
      onTitel={kanWijzigen ? (title) => zet({ title }) : undefined}
      tags={
        inKoelkast ? <nldd-tag text="Koelkast" color="hemelblauw" size="sm" />
        : afgewezen ? <nldd-tag text="Afgewezen" color="critical" size="sm" />
        : undefined
      }
      stap={
        // Terug uit de laatste fase gaat via Fase: er is niet één fase om naar terug te gaan.
        laatste && casus.fase !== laatste.id && !faseVast && (
          <NlddButton variant="secondary" startIcon="check-mark" onClick={() => void kiesFase(laatste.id)?.catch(() => undefined)} text="Afronden" />
        )
      }
      toevoegen={kanWijzigen ? [
        { text: 'Teamlid', icon: 'person', onSelect: () => setNieuw('team') },
        { text: 'Soort', icon: 'tag', onSelect: () => setNieuw('soort') },
        { text: 'Mattermost-kanaal', icon: 'message-rectangle-text', onSelect: () => setNieuw('kanaal') },
      ] : undefined}
      acties={kanWijzigen && !inKoelkast && !afgewezen ? [
        { text: 'In de koelkast zetten', icon: 'pause', onSelect: () => setKoelkast(true) },
        { text: 'Afwijzen', icon: 'dismiss', onSelect: () => setAfwijzen(true) },
      ] : undefined}
      aangemaakt={casus.created_at}
      bijgewerkt={casus.updated_at}
    >
      <Eigenschappen>
        <KeuzeVeld
          key={`${fases.length ? 'fases' : 'laden'}-${herstel}`}
          label="Fase"
          options={faseOptions}
          value={casus.fase}
          disabled={faseVast}
          onKies={kiesFase}
        />
        <Eigenschap label="Trekker">
          {trekker ? <PersonName id={trekker.person_id} naam={trekker.person_naam} size="sm" /> : <Waarde leeg />}
        </Eigenschap>
        <Eigenschap label="Lead">
          <NlddActionText text={casus.lead?.title ?? 'Open lead'} size="sm" onClick={() => openLeadDetail(casus.lead_id)} />
        </Eigenschap>
      </Eigenschappen>
      <nldd-container gap="6">
        {inKoelkast && (
          <nldd-text size="sm" color="secondary">
            <p>
              De fase staat vast zolang de casus in de koelkast staat. Haal hem er eerst uit, of sleep hem op het bord naar een
              andere fase.
            </p>
          </nldd-text>
        )}
        {afgewezen && (
          <nldd-text size="sm" color="secondary">
            <p>De fase staat vast zolang de casus is afgewezen. Heropen hem eerst, of sleep hem op het bord naar een andere fase.</p>
          </nldd-text>
        )}
        {/* Wat er in deze fase gebeurt en wanneer de casus door mag. */}
        {huidige?.omschrijving && <nldd-text size="sm" color="secondary"><p>{huidige.omschrijving}</p></nldd-text>}
        {huidige?.door_als && (
          <nldd-text size="sm" color="secondary">
            <p><strong>{faseIndex === fases.length - 1 ? 'Klaar als' : 'Door als'}:</strong> {huidige.door_als}</p>
          </nldd-text>
        )}
      </nldd-container>

      {/* De koelkast: los van de fase, die blijft staan. De knoppen alleen
          voor wie de casus mag wijzigen; een kijker ziet wel waarom. */}
      {casus.afgewezen_sinds ? (
        <nldd-box background="tinted">
          <nldd-container gap="6" padding="12">
            <nldd-text size="sm" weight="bold">
              <p>Afgewezen op {formatDateLong(casus.afgewezen_sinds)}</p>
            </nldd-text>
            {casus.afgewezen_door && <nldd-text size="sm"><p>{stilstandLabel('afgewezen', casus.afgewezen_door)}</p></nldd-text>}
            {casus.afgewezen_reden && <nldd-text size="sm"><p>{casus.afgewezen_reden}</p></nldd-text>}
            {kanWijzigen && (
              <nldd-container layout="row" gap="8">
                <NlddButton variant="secondary" size="sm" text="Heropenen" loading={heropen.isPending} onClick={() => heropen.mutate(casus.id)} />
                <NlddButton variant="neutral-transparent" size="sm" startIcon="pencil" text="Afwijzing aanpassen" onClick={() => setAfwijzen(true)} />
              </nldd-container>
            )}
          </nldd-container>
        </nldd-box>
      ) : casus.koelkast_sinds ? (
        <nldd-box background="tinted">
          <nldd-container gap="6" padding="12">
            <nldd-text size="sm" weight="bold">
              <p>In de koelkast sinds {formatDateLong(casus.koelkast_sinds)}</p>
            </nldd-text>
            {casus.koelkast_door && <nldd-text size="sm"><p>{stilstandLabel('koelkast', casus.koelkast_door)}</p></nldd-text>}
            {casus.koelkast_reden && <nldd-text size="sm"><p>{casus.koelkast_reden}</p></nldd-text>}
            {casus.koelkast_verwacht_terug && (
              <nldd-text size="sm" color="secondary">
                <p>
                  Terug verwacht: {formatDateLong(casus.koelkast_verwacht_terug)}
                  {isOverdue(casus.koelkast_verwacht_terug) ? ' (datum voorbij)' : ''}
                </p>
              </nldd-text>
            )}
            {kanWijzigen && (
              <nldd-container layout="row" gap="8">
                <NlddButton variant="secondary" size="sm" text="Uit de koelkast" loading={uitKoelkast.isPending} onClick={() => uitKoelkast.mutate(casus.id)} />
                <NlddButton variant="neutral-transparent" size="sm" startIcon="pencil" text="Reden of datum aanpassen" onClick={() => setKoelkast(true)} />
              </nldd-container>
            )}
          </nldd-container>
        </nldd-box>
      ) : null}
      <TekstVeld
        label="Beschrijving"
        placeholder="Waar gaat deze casus over?"
        tekst={casus.description ?? ''}
        bezig={updateCasus.isPending}
        vast={!kanWijzigen}
        onOpslaan={(description) => updateCasus.mutateAsync({ id: casus.id, data: { description } })}
      />

      {casus.team.length > 0 && (
        <DetailSection
          title="Casusteam"
          count={casus.team.length}
        >
            <nldd-list appearance="simple" dividers="never" accessible-label="Casusteam">
              {casus.team.map((lid) => (
                <PersonRow
                  key={lid.id}
                  person={{ id: lid.person_id, naam: lid.person_naam, functie: lid.person_functie ?? undefined }}
                  status={<nldd-tag text={CASUSTEAM_ROL_LABELS[lid.rol] ?? lid.rol} color="neutral" size="sm" />}
                >
                  {/* Jezelf eruit halen mag altijd. */}
                  {(kanWijzigen || lid.person_id === currentPerson?.id) && (
                    <nldd-cell>
                      <NlddIconButton
                        icon="trash"
                        accessibleLabel="Uit het team halen"
                        variant="neutral-transparent"
                        size="sm"
                        onClick={() => removeTeamlid.mutate({ casusId: casus.id, rpId: lid.id })}
                      />
                    </nldd-cell>
                  )}
                </PersonRow>
              ))}
            </nldd-list>
        </DetailSection>
      )}

      {/* De eindeisen zoals het team ze naliep toen de casus in de laatste
          fase kwam. */}
      {eindEisen.length > 0 && (
        <DetailSection
          title="Deliverables"
          count={eindEisen.filter((e) => e.akkoord).length}
        >
          <EisenMomentopname titel={`${eindEisen.filter((e) => e.akkoord).length} van ${eindEisen.length} af`} eisen={eindEisen} />
        </DetailSection>
      )}

      {!!casus.soorten?.length && (
        <DetailSection
          title="Soorten"
          count={casus.soorten.length}
          action={kanWijzigen && <NlddButton variant="neutral-transparent" size="sm" text="Bewerken" accessibleLabel="Soorten bewerken" onClick={() => setNieuw('soort')} />}
        >
          <CasusSoortTags soorten={casus.soorten} />
        </DetailSection>
      )}

      {/* Het kanaal van de lead gaat bij de start mee; hier is ook een
          ander kanaal te koppelen. Bouwmeester zet er de voortgang in. */}
      <MattermostChannelsSection
        scope={{ type: 'casus', id: casus.id }}
        kanBeheren={kanWijzigen}
        koppelen={nieuw === 'kanaal'}
        onKoppelenKlaar={() => setNieuw(null)}
      />

      {heeftStart && (
        <DetailSection title="Startvoorwaarden">
          <nldd-container gap="4">
            {sv.casustype && <Rij label="Intern of satelliet" value={CASUS_TYPE_LABELS[sv.casustype]} />}
            {/* De vragen zoals ze bij de start luidden, ook als het initiatief
                ze later anders stelt. Wat open bleef, staat er niet. */}
            {antwoorden.map((a) => (
              <Rij key={a.vraag_id} label={(a.vraag ?? a.vraag_id).replace(/\?\s*$/, '')} value={antwoordTekst(a.waarde)} />
            ))}
          </nldd-container>
          {/* De acceptatiecriteria zoals het team ze bij de start naliep. */}
          {sv.acceptatiecriteria && sv.acceptatiecriteria.length > 0 && (
            <nldd-container gap="6">
              <nldd-text size="xs" weight="medium" color="secondary"><p>Acceptatiecriteria</p></nldd-text>
              {sv.acceptatiecriteria.map((a) => (
                <nldd-container key={a.criterium} layout="row" gap="8" vertical-alignment="top">
                  {a.akkoord ? (
                    <nldd-icon icon="check-mark-circle" size="16" color="success" aria-hidden="true" />
                  ) : (
                    <nldd-icon icon="circle" size="16" aria-hidden="true" />
                  )}
                  <nldd-container gap="2" grow width="0">
                    <nldd-text size="sm">
                      <p>
                        {a.criterium}
                        <nldd-visually-hidden>{a.akkoord ? ' (voldaan)' : ' (niet voldaan)'}</nldd-visually-hidden>
                      </p>
                    </nldd-text>
                    {a.opmerking && <nldd-text size="xs" color="secondary"><p>{a.opmerking}</p></nldd-text>}
                  </nldd-container>
                </nldd-container>
              ))}
            </nldd-container>
          )}
          {/* De starteisen van de soorten zoals het team ze bij de start naliep. */}
          {sv.start_eisen && sv.start_eisen.length > 0 && <EisenMomentopname titel="Voorwaarden om te starten" eisen={sv.start_eisen} />}
          {sv.toelichting && (
            <nldd-container gap="4">
              <nldd-text size="xs" weight="medium" color="secondary"><p>Toelichting</p></nldd-text>
              <RichTextDisplay content={sv.toelichting} />
            </nldd-container>
          )}
        </DetailSection>
      )}

      <CasusKanaalberichten casusId={casus.id} kanBeheren={kanWijzigen} />

      {(casus.organization || initiatief) && (
        <DetailSection title="Gegevens">
          <Eigenschappen>
            {casus.organization && (
              <Eigenschap label="Organisatie">
                <Waarde>{casus.organization}</Waarde>
              </Eigenschap>
            )}
            {initiatief && (
              <Eigenschap label="Initiatief">
                <DingLink ding={{ soort: 'initiatief', id: initiatief.id }} naam={initiatief.naam} />
              </Eigenschap>
            )}
          </Eigenschappen>
        </DetailSection>
      )}
    </DetailVenster>
      <CasusTeamModal casus={nieuw === 'team' ? casus : null} onClose={() => setNieuw(null)} />
      {/* Meteen opgeslagen per vinkje. Alleen soorten van het eigen initiatief. */}
      <Modal open={nieuw === 'soort'} onClose={() => setNieuw(null)} title="Soorten" size="sm">
        <CasusSoortenKiezer
          soorten={alleSoorten ?? []}
          gekozen={(casus.soorten ?? []).map((s) => s.id)}
          onChange={(ids) => zetSoorten.mutate({ casusId: casus.id, soortIds: ids })}
        />
      </Modal>
      <KoelkastModal casus={koelkast ? casus : null} onClose={() => setKoelkast(false)} />
      <AfwijzenModal casus={afwijzen ? casus : null} onClose={() => setAfwijzen(false)} />

      <CasusAfrondenModal
          casus={afronden ? casus : null}
          fase={laatste ?? null}
          onClose={() => {
            setAfronden(false);
            setHerstel((h) => h + 1);
          }}
        />
    </>
  );
}

function Rij({ label, value }: { label: string; value: string }) {
  return (
    <nldd-container layout="row" gap="8">
      <nldd-text size="sm" color="secondary"><p>{label}:</p></nldd-text>
      <nldd-text size="sm" weight="medium"><p>{value}</p></nldd-text>
    </nldd-container>
  );
}
