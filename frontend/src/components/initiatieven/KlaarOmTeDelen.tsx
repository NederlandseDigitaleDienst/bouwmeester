import { useState } from 'react';

import { CasusNaarBuiten } from '@/components/casussen/CasusNaarBuiten';
import { NaarBuiten } from '@/components/casussen/NaarBuiten';
import { OnderzoeksverslagBlok } from '@/components/casussen/OnderzoeksverslagBlok';
import { DetailSection } from '@/components/common/DetailSection';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { LoadError } from '@/components/common/LoadError';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useKlaarOmTeDelen } from '@/hooks/useInitiatieven';
import { IssueStatus, type InitiatiefDetail, type KlaarCasus, type KlaarVraag } from '@/types';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';

/** Zoveel afgeronde vragen staan er eerst; de rest achter een knop. */
const ZICHTBAAR = 5;

type Geopend = { soort: 'vraag'; id: string } | { soort: 'casus'; id: string } | null;

/**
 * De stand van een vraag of casus. "In een update" alleen zolang hij buiten
 * is: na intrekken staat hij in geen update meer te lezen. De backend zegt
 * dat ook al (`in_gepubliceerde_update`), dit houdt het scherm gelijk.
 */
function stand(item: { published_at: string | null; in_gepubliceerde_update: boolean }) {
  if (!item.published_at) return { tekst: 'Binnen', kleur: 'coolgray' as const };
  return { tekst: item.in_gepubliceerde_update ? 'In een update' : 'Vrijgegeven', kleur: 'groen' as const };
}

/**
 * Het begin van de tab Updates: wat er af is en waar een update op kan
 * voortbouwen. Afgeronde onderzoeksvragen (met hun verslag) en afgeronde
 * casussen met de lessen eruit. Per stuk open je een paneel om de tekst
 * voor buiten te schrijven en vrij te geven; wat vrijgegeven is, kun je in
 * een nieuwe update meenemen.
 *
 * Hier staan interne titels en lessen: alleen leden zien deze tab. Naar
 * buiten gaat alleen wat iemand in het paneel schrijft en vrijgeeft, en
 * vrijgeven kan alleen wie `canEdit` heeft (bijdrager of eigenaar).
 */
export function KlaarOmTeDelen({ initiatief, canEdit }: { initiatief: InitiatiefDetail; canEdit: boolean }) {
  const { data, isLoadingError, refetch } = useKlaarOmTeDelen(initiatief.id);
  const [geopend, setGeopend] = useState<Geopend>(null);
  const [alleVragen, setAlleVragen] = useState(false);
  if (isLoadingError) return <LoadError what="Wat klaar is om te delen" singular onRetry={refetch} />;
  if (!data) return null;

  const vraag = geopend?.soort === 'vraag' ? data.vragen.find((v) => v.id === geopend.id) : undefined;
  const casus = geopend?.soort === 'casus' ? data.casussen.find((c) => c.id === geopend.id) : undefined;

  return (
    <nldd-container gap="8">
      <nldd-title size="display-5" heading-level={3} text="Klaar om te delen" />
      <nldd-text size="xs" color="secondary">
        <p>
          Wat er af is. Schrijf per stuk een tekst voor buiten en geef hem vrij; daarna kun je hem meenemen in een nieuwe
          update.
        </p>
      </nldd-text>
      <nldd-container gap="24" padding-top="8">
        <DetailSection title="Beantwoorde onderzoeksvragen" count={data.vragen.length}>
          {data.vragen.length === 0 ? (
            <nldd-text size="sm" color="secondary">
              <p>Nog geen afgeronde onderzoeksvragen. Een vraag is af na de Definition of Done, in de Backlog.</p>
            </nldd-text>
          ) : (
            <Lijst
              rijen={alleVragen ? data.vragen : data.vragen.slice(0, ZICHTBAAR)}
              label="Beantwoorde onderzoeksvragen"
              wat="onderzoeksvragen"
            >
              {(v) => (
                <LijstRij
                  key={v.id}
                  titel={v.titel}
                  feiten={vraagFeiten(v)}
                  status={stand(v)}
                  onOpen={() => setGeopend({ soort: 'vraag', id: v.id })}
                />
              )}
            </Lijst>
          )}
          {data.vragen.length > ZICHTBAAR && (
            <nldd-container horizontal-alignment="left">
              <NlddButton
                variant="neutral-transparent"
                size="sm"
                onClick={() => setAlleVragen((a) => !a)}
                text={alleVragen ? 'Toon alleen de nieuwste' : `Toon alle ${data.vragen.length}`}
              />
            </nldd-container>
          )}
        </DetailSection>
        <DetailSection title="Afgeronde casussen en lessen" count={data.casussen.length}>
          {data.casussen.length === 0 ? (
            <nldd-text size="sm" color="secondary">
              <p>Nog geen afgeronde casussen. Een casus is af als hij in de laatste fase van de casusfunnel staat.</p>
            </nldd-text>
          ) : (
            <Lijst rijen={data.casussen} label="Afgeronde casussen" wat="casussen">
              {(c) => (
                <LijstRij
                  key={c.id}
                  titel={c.titel}
                  feiten={casusFeiten(c)}
                  status={stand(c)}
                  onOpen={() => setGeopend({ soort: 'casus', id: c.id })}
                />
              )}
            </Lijst>
          )}
        </DetailSection>
      </nldd-container>

      {vraag && (
        <Modal
          open
          onClose={() => setGeopend(null)}
          title={vraag.titel}
          size="lg"
          placement="right"
        >
          <nldd-container gap="24">
            <nldd-text size="sm" color="secondary"><p>{vraag.casus_titel ? `Casus: ${vraag.casus_titel}` : 'Zonder casus'}</p></nldd-text>
            <OnderzoeksverslagBlok issue={alsVraag(vraag, initiatief.id)} kanVrijgeven={canEdit} />
            <NaarBuiten key={vraag.id} issue={alsVraag(vraag, initiatief.id)} kanVrijgeven={canEdit} />
          </nldd-container>
        </Modal>
      )}
      {casus && (
        <Modal
          open
          onClose={() => setGeopend(null)}
          title={casus.titel}
          size="lg"
          placement="right"
        >
          <CasusNaarBuiten key={casus.id} casus={casus} kanWijzigen={canEdit} />
        </Modal>
      )}
    </nldd-container>
  );
}

/** Een afgeronde vraag uit het overzicht, in de vorm die de blokken verwachten. */
function alsVraag(v: KlaarVraag, initiatiefId: string) {
  return {
    id: v.id,
    casus_id: v.casus_id,
    // Een vraag zonder casus staat onder het initiatief.
    initiatief_id: initiatiefId,
    is_onderzoeksvraag: true,
    status: IssueStatus.DONE,
    public_title: v.public_title,
    public_answer: v.public_answer,
    published_at: v.published_at,
  };
}

function vraagFeiten(v: KlaarVraag): (string | false)[] {
  if (v.published_at) return [`Buiten: ${v.public_title ?? ''}`, !!v.verslag_openbaar && 'met verslag'];
  return [v.casus_titel ? `Casus: ${v.casus_titel}` : 'Zonder casus'];
}

function casusFeiten(c: KlaarCasus): string[] {
  if (c.published_at) return [`Buiten: ${c.public_title ?? ''}`];
  const lessen = richTextToPlain(c.lessen ?? '').trim();
  return [lessen ? `Lessen: ${kort(lessen, 120)}` : 'Nog geen lessen vastgelegd'];
}
