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

/** Zoveel staan er eerst; de rest achter een knop. */
const ZICHTBAAR = 5;

type Geopend = { soort: 'vraag'; id: string } | { soort: 'casus'; id: string } | null;

/**
 * De stand van een vraag of casus. "In een update" alleen zolang hij buiten
 * is: na intrekken staat hij in geen update meer te lezen. De backend zegt
 * dat ook al (`in_gepubliceerde_update`), dit houdt het scherm gelijk.
 */
function stand(item: { published_at: string | null; in_gepubliceerde_update: boolean }) {
  if (!item.published_at) return { tekst: 'Nog binnen', kleur: 'coolgray' as const, rang: 0 };
  return item.in_gepubliceerde_update
    ? { tekst: 'In een update', kleur: 'groen' as const, rang: 2 }
    : { tekst: 'Vrijgegeven', kleur: 'groen' as const, rang: 1 };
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
  const [alles, setAlles] = useState(false);
  if (isLoadingError) return <LoadError what="Wat klaar is om te delen" singular onRetry={refetch} />;
  if (!data) return null;

  // Vragen en casussen in één lijst: wat nog binnen is eerst, want daar moet je iets mee.
  const rijen = [
    ...data.vragen.map((v) => ({ soort: 'vraag' as const, id: v.id, titel: v.titel, feiten: vraagFeiten(v), stand: stand(v) })),
    ...data.casussen.map((c) => ({ soort: 'casus' as const, id: c.id, titel: c.titel, feiten: casusFeiten(c), stand: stand(c) })),
  ].sort((a, b) => a.stand.rang - b.stand.rang);

  const vraag = geopend?.soort === 'vraag' ? data.vragen.find((v) => v.id === geopend.id) : undefined;
  const casus = geopend?.soort === 'casus' ? data.casussen.find((c) => c.id === geopend.id) : undefined;

  return (
    <DetailSection onPage title="Klaar om te delen" count={rijen.length}>
      <nldd-text size="sm" color="secondary">
        <p>
          {rijen.length > 0
            ? 'Schrijf per stuk een tekst voor buiten en geef hem vrij. Daarna kan hij mee in een update.'
            : 'Hier komen onderzoeksvragen die af zijn en casussen in de laatste fase van de casusfunnel.'}
        </p>
      </nldd-text>
      {rijen.length > 0 && (
        <Lijst rijen={alles ? rijen : rijen.slice(0, ZICHTBAAR)} label="Klaar om te delen" wat="onderdelen">
          {(rij) => (
            <LijstRij
              key={rij.id}
              titel={rij.titel}
              feiten={rij.feiten}
              status={rij.stand}
              onOpen={() => setGeopend({ soort: rij.soort, id: rij.id })}
            />
          )}
        </Lijst>
      )}
      {rijen.length > ZICHTBAAR && (
        <nldd-container horizontal-alignment="left">
          <NlddButton
            variant="neutral-transparent"
            size="sm"
            onClick={() => setAlles((a) => !a)}
            text={alles ? 'Toon minder' : `Toon alle ${rijen.length}`}
          />
        </nldd-container>
      )}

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
    </DetailSection>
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
  if (v.published_at) return ['Onderzoeksvraag', `Buiten: ${v.public_title ?? ''}`, !!v.verslag_openbaar && 'met verslag'];
  return ['Onderzoeksvraag', !!v.casus_titel && `bij ${v.casus_titel}`];
}

function casusFeiten(c: KlaarCasus): string[] {
  if (c.published_at) return ['Casus', `Buiten: ${c.public_title ?? ''}`];
  const lessen = richTextToPlain(c.lessen ?? '').trim();
  return ['Casus', lessen ? `Lessen: ${kort(lessen, 120)}` : 'nog geen lessen vastgelegd'];
}
